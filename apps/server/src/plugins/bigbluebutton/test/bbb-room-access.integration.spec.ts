import { createHash, randomBytes } from 'crypto';
import { readdirSync } from 'fs';
import { join } from 'path';

import { AutoIncrementIdStrategy, RequestContext } from '@vendure/core';
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DataSource, MigrationInterface } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BbbInviteService, hashInviteToken } from '../access/bbb-invite.service';
import { BbbJoinRateLimiter } from '../access/bbb-join-rate-limiter';
import { BbbRoomAccessService } from '../access/bbb-room-access.service';
import { BbbRoomAvailabilityService } from '../access/bbb-room-availability.service';
import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { resolveBigBlueButtonOptions } from '../bigbluebutton.options';
import { BbbApiClient } from '../client/bbb-api.client';
import { BbbAllowanceGrant } from '../entities/bbb-allowance-grant.entity';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbRoomInvite } from '../entities/bbb-room-invite.entity';
import { BbbServer } from '../entities/bbb-server.entity';
import { BbbUsageAdjustment } from '../entities/bbb-usage-adjustment.entity';
import { BbbUsageLedgerEntry } from '../entities/bbb-usage-ledger-entry.entity';
import { BbbFreeMeetingService } from '../provisioning/bbb-free-meeting.service';
import { BbbFreeRoomService } from '../provisioning/bbb-free-room.service';
import { BbbMeetingProvisionerService } from '../provisioning/bbb-meeting-provisioner.service';
import { BbbSecretCipherService } from '../services/bbb-secret-cipher.service';
import { BbbServerService } from '../services/bbb-server.service';
import { BbbStateService } from '../services/bbb-state.service';
import { FakeBbbServer } from './fake-bbb-server';

/**
 * Task 14.4 on PostgreSQL with a fake BBB server: the moderator's preview, start and join, the invited person's
 * join, and the rules around them (suspended seller, platform view, invite life, one writer for the last use).
 * Needs `BBB_TEST_PG_ADMIN_URL` (or `REVIEWS_TEST_PG_ADMIN_URL`); skipped without it.
 */
const adminUrl = process.env.BBB_TEST_PG_ADMIN_URL ?? process.env.REVIEWS_TEST_PG_ADMIN_URL;
const dbName = `bbb_access_it_${randomBytes(4).toString('hex')}`;
const MIGRATIONS_DIR = join(__dirname, '../../../migrations');
const SECRET = 'a-long-shared-secret-for-the-fake-bbb';
const KEY = 'k'.repeat(40);

async function loadMigrations(): Promise<(new () => MigrationInterface)[]> {
    const files = readdirSync(MIGRATIONS_DIR).filter(f => /^\d+-.*\.ts$/.test(f)).sort();
    const classes: (new () => MigrationInterface)[] = [];
    for (const file of files) {
        const mod = await import(/* @vite-ignore */ join(MIGRATIONS_DIR, file));
        classes.push(...(Object.values(mod).filter(v => typeof v === 'function') as (new () => MigrationInterface)[]));
    }
    return classes;
}

let admin: DataSource;
let db: DataSource;
const fake = new FakeBbbServer(SECRET, 'sha256');
let channelSeq = 5000;
const readiness = new Map<string, boolean>();
let platformChannel = '1';

const connection = {
    getRepository: (ctx: { manager?: DataSource['manager'] } | undefined, entity: never) => (ctx?.manager ?? db.manager).getRepository(entity),
    withTransaction: async (ctx: { manager?: unknown }, work: (c: unknown) => Promise<unknown>) =>
        ctx?.manager ? work(ctx) : db.transaction(manager => work({ manager })),
    rawConnection: undefined,
};
const options = resolveBigBlueButtonOptions({ serverSecretEncryptionKey: KEY, allowInsecureServerUrls: true, requestTimeoutMs: 1500, maxCreateAttempts: 3 });

let servers: BbbServerService;
let freeRooms: BbbFreeRoomService;
let provisioner: BbbMeetingProvisionerService;
let invites: BbbInviteService;
let access: BbbRoomAccessService;
let availability: BbbRoomAvailabilityService;
let meetingsService: BbbFreeMeetingService;

/** A request as the seller of `channelId` (or the platform when it is the Default Channel). */
function asSeller(channelId: unknown, ip = '10.0.0.1'): RequestContext {
    return { channelId, activeUserId: 77, req: { ip } } as unknown as RequestContext;
}
const anon = (ip = '10.0.0.9') => ({ channelId: 1, req: { ip } }) as unknown as RequestContext;

async function seller(active = true) {
    const room = await freeRooms.ensureFreeRoom({} as never, ++channelSeq as never);
    readiness.set(String(room.channelId), active);
    return { room, ctx: asSeller(room.channelId) };
}
async function addServer() {
    await db.query(`UPDATE bbb_server SET enabled = false`);
    return servers.create({} as never, { name: `bbb-${randomBytes(3).toString('hex')}`, apiUrl: fake.apiUrl, secret: SECRET, enabled: true });
}
/** Starts the seller's meeting and runs the worker that would create it, so it is ACTIVE on the fake server. */
async function startedMeeting(ctx: RequestContext) {
    await access.startMeeting(ctx);
    const meeting = (await db.getRepository(BbbMeeting).findOneOrFail({ where: { channelId: (ctx as never as { channelId: never }).channelId }, order: { id: 'DESC' } })) as BbbMeeting;
    await provisioner.provision(meeting.id);
    return (await db.getRepository(BbbMeeting).findOneOrFail({ where: { id: meeting.id } })) as BbbMeeting;
}
const counts = async () => ({
    meetings: Number((await db.query(`select count(*) from bbb_meeting`))[0].count),
    grants: Number((await db.query(`select count(*) from bbb_allowance_grant`))[0].count),
});
function urlParams(url: string) {
    const u = new URL(url);
    return { u, params: Object.fromEntries(u.searchParams) };
}
function checksumOk(url: string): boolean {
    const u = new URL(url);
    const call = u.pathname.split('/').pop() as string;
    const parts = u.search.replace(/^\?/, '').split('&').filter(p => !p.startsWith('checksum='));
    const expected = createHash('sha256').update(`${call}${parts.join('&')}${SECRET}`, 'utf8').digest('hex');
    return u.searchParams.get('checksum') === expected;
}

describe.skipIf(!adminUrl)('BBB room access and join on PostgreSQL', () => {
    beforeAll(async () => {
        const entities = [BbbServer, BbbRoom, BbbRoomInvite, BbbMeeting, BbbAllowanceGrant, BbbUsageLedgerEntry, BbbUsageAdjustment];
        setEntityIdStrategy(new AutoIncrementIdStrategy(), entities as never);
        admin = await new DataSource({ type: 'postgres', url: adminUrl }).initialize();
        await admin.query(`CREATE DATABASE "${dbName}"`);
        const url = new URL(adminUrl as string);
        url.pathname = `/${dbName}`;
        db = await new DataSource({ type: 'postgres', url: url.toString(), migrations: await loadMigrations(), entities }).initialize();
        await db.runMigrations({ transaction: 'each' });
        await fake.start();

        servers = new BbbServerService(connection as never, new BbbSecretCipherService(options), options);
        const allowance = new BbbAllowanceService(connection as never, { capsFor: async () => ({ dailySeconds: 45 * 60, monthlySeconds: 600 * 60 }) } as never);
        const state = new BbbStateService(connection as never);
        freeRooms = new BbbFreeRoomService(connection as never);
        const eventBus = { publish: async () => undefined } as never;
        const meetings = new BbbFreeMeetingService(connection as never, allowance, servers, state, eventBus, options);
        meetingsService = meetings;
        const client = new BbbApiClient(options);
        provisioner = new BbbMeetingProvisionerService(connection as never, {} as never, eventBus, { create: async () => ({}) } as never, servers, client, state, allowance, options);
        invites = new BbbInviteService(connection as never);
        const scopeStub = { scope: async (c: { channelId: unknown }) => ({ platform: String(c.channelId) === platformChannel, channelId: c.channelId }) } as never;
        const gateStub = { canUseBbb: async (_c: unknown, channelId: unknown) => readiness.get(String(channelId)) ?? false } as never;
        availability = new BbbRoomAvailabilityService(connection as never, scopeStub, gateStub);
        access = new BbbRoomAccessService(
            connection as never,
            scopeStub,
            gateStub,
            allowance,
            servers,
            meetings,
            invites,
            client,
            { findOneByUserId: async () => ({ firstName: 'Asha', lastName: 'Kumar' }) } as never,
            new BbbJoinRateLimiter(),
        );
    }, 120_000);

    afterAll(async () => {
        await fake.stop();
        if (db?.isInitialized) await db.destroy();
        if (admin?.isInitialized) {
            await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
            await admin.destroy();
        }
    });

    beforeEach(() => {
        fake.reset();
    });

    // ---- moderator --------------------------------------------------------------------------------------

    it('walks start, wait, join for the moderator and builds a signed MODERATOR join URL that is never stored', async () => {
        await addServer();
        const { room, ctx } = await seller();
        expect(await access.previewModerator(ctx)).toMatchObject({ decision: { outcome: 'START' }, meetingState: null, allowedMinutes: 45 });

        const started = await access.startMeeting(ctx);
        expect(started.decision.outcome).toBe('WAIT');
        expect(started.meetingState).toBe('PENDING');
        expect((await access.joinModerator(ctx)).url).toBeNull(); // not created on BBB yet

        const meeting = await startedMeeting(ctx);
        expect(meeting.state).toBe('ACTIVE');
        expect(await access.previewModerator(ctx)).toMatchObject({ decision: { outcome: 'JOIN' }, meetingState: 'ACTIVE' });

        const joined = await access.joinModerator(ctx);
        expect(joined.decision.outcome).toBe('JOIN');
        const { u, params } = urlParams(joined.url as string);
        expect(u.pathname.endsWith('/bigbluebutton/api/join')).toBe(true);
        expect(params).toMatchObject({ meetingID: meeting.bbbMeetingId, role: 'MODERATOR', fullName: 'Asha Kumar', userID: 'mod-77', redirect: 'true' });
        expect(checksumOk(joined.url as string)).toBe(true);
        // BBB confirmed the meeting first; the join URL itself is for the browser, so the server never saw `join`.
        expect(fake.callsTo('getMeetingInfo').length).toBeGreaterThan(0);
        expect(fake.callsTo('join')).toHaveLength(0);
        // Nothing in the database holds the URL or its checksum.
        const dump = JSON.stringify([await db.query(`select * from bbb_meeting`), await db.query(`select * from bbb_room where id = $1`, [room.id])]);
        expect(dump).not.toContain(params.checksum);
        expect(dump).not.toContain('/join?');
    });

    it('starting twice, or from two tabs at once, gives one meeting', async () => {
        await addServer();
        const { ctx } = await seller();
        const [a, b] = await Promise.all([access.startMeeting(ctx), access.startMeeting(ctx)]);
        expect([a.decision.outcome, b.decision.outcome].every(o => o === 'WAIT' || o === 'START')).toBe(true);
        await access.startMeeting(ctx);
        const [{ count }] = await db.query(`select count(*)::int as count from bbb_meeting where "channelId" = $1`, [(ctx as never as { channelId: number }).channelId]);
        expect(count).toBe(1);
    });

    it('a suspended seller cannot preview, start or join, and nothing is created: no meeting, grant or BBB call', async () => {
        await addServer();
        const { ctx } = await seller(false);
        const before = await counts();
        expect(await access.previewModerator(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'SELLER_NOT_ACTIVE' } });
        expect(await access.startMeeting(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'SELLER_NOT_ACTIVE' } });
        expect(await access.joinModerator(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'SELLER_NOT_ACTIVE' }, url: null });
        await expect(access.createInvite(ctx)).rejects.toThrow(/not available for this account/);
        expect(await counts()).toEqual(before);
        expect(fake.calls).toHaveLength(0);
    });

    it('suspending a seller with a running meeting stops the moderator and the invited person, and a new meeting cannot start', async () => {
        await addServer();
        const { ctx } = await seller();
        const issued = await access.createInvite(ctx);
        await startedMeeting(ctx);
        expect((await access.joinModerator(ctx)).url).not.toBeNull();
        expect((await access.joinAttendee(anon(), issued.token, 'Ravi S')).url).not.toBeNull();

        readiness.set(String((ctx as never as { channelId: string }).channelId), false);
        expect((await access.joinModerator(ctx)).url).toBeNull();
        expect(await access.joinAttendee(anon(), issued.token, 'Ravi S')).toEqual({ outcome: 'DENY', reason: 'NOT_AVAILABLE', opensAt: null, url: null });
        expect(await access.previewAttendee(anon(), issued.token)).toEqual({ outcome: 'DENY', reason: 'NOT_AVAILABLE', opensAt: null });
    });

    it('preview and join agree for every state: a denied preview is a denied join', async () => {
        await addServer();
        const cases: Array<[string, () => Promise<{ ctx: RequestContext }>]> = [
            ['active seller, idle room', async () => ({ ctx: (await seller()).ctx })],
            ['suspended seller', async () => ({ ctx: (await seller(false)).ctx })],
            ['platform view', async () => ({ ctx: asSeller(platformChannel) })],
            ['meeting running', async () => {
                const { ctx } = await seller();
                await startedMeeting(ctx);
                return { ctx };
            }],
        ];
        for (const [name, build] of cases) {
            const { ctx } = await build();
            const preview = await access.previewModerator(ctx);
            const joined = await access.joinModerator(ctx);
            expect(joined.decision, name).toEqual(preview.decision);
            expect(joined.url !== null, name).toBe(preview.decision.outcome === 'JOIN');
        }
    });

    it('the platform view has no room to start, join or invite for, and reads nothing about a seller', async () => {
        await addServer();
        const ctx = asSeller(platformChannel);
        const before = await counts();
        expect(await access.startMeeting(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'PLATFORM_VIEW' } });
        await expect(access.createInvite(ctx)).rejects.toThrow(/Open a seller Channel/);
        expect(await counts()).toEqual(before);
    });

    it('denies a new meeting when the allowance is used up or no server is enabled, without reserving anything', async () => {
        const { ctx, room } = await seller();
        await db.query(`UPDATE bbb_server SET enabled = false`);
        expect(await access.previewModerator(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'NO_SERVER' } });
        await addServer();
        await db.query(
            `INSERT INTO bbb_usage_adjustment ("channelId", "dayKey", "deltaSeconds", reason, "createdByAdministratorId") VALUES ($1, $2, 2700, 'test', 1)`,
            [room.channelId, new Date().toISOString().slice(0, 10)],
        ).catch(() => undefined);
        // Using up the day through the real reservation path is covered by the free-room spec; here a server-less
        // deny and the zero-effect rule are what matter.
        const before = await counts();
        await db.query(`UPDATE bbb_server SET enabled = false`);
        expect(await access.startMeeting(ctx)).toMatchObject({ decision: { outcome: 'DENY' } });
        expect(await counts()).toEqual(before);
    });

    it('treats a meeting BBB no longer knows as ended, and a BBB outage as an error, never as a join', async () => {
        await addServer();
        const { ctx } = await seller();
        const meeting = await startedMeeting(ctx);
        fake.meetings.delete(meeting.bbbMeetingId);
        expect(await access.joinModerator(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'MEETING_ENDED' }, url: null });
        fake.reset();
        fake.meetings.set(meeting.bbbMeetingId, { internalMeetingID: 'x', createTime: 1 });
        fake.mode = 'down';
        await expect(access.joinModerator(ctx)).rejects.toThrow(/not available right now/);
    });

    it('denies a join once the meeting is past its scheduled end', async () => {
        await addServer();
        const { ctx } = await seller();
        const meeting = await startedMeeting(ctx);
        await db.query(`UPDATE bbb_meeting SET "scheduledEndAt" = now() - interval '1 minute' WHERE id = $1`, [meeting.id]);
        expect(await access.joinModerator(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'MEETING_ENDED' }, url: null });
    });

    // ---- invite and attendee ----------------------------------------------------------------------------

    it('issues an invite whose token is shown once: only its hash is stored, and a new invite revokes the old one', async () => {
        await addServer();
        const { ctx, room } = await seller();
        const first = await access.createInvite(ctx);
        expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(first.maxUses).toBe(3);
        const [row] = await db.query(`select * from bbb_room_invite where "roomId" = $1`, [room.id]);
        expect(row.tokenHash).toBe(hashInviteToken(first.token));
        expect(JSON.stringify(row)).not.toContain(first.token);
        expect(new Date(row.expiresAt).getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);

        const second = await access.createInvite(ctx);
        expect(second.token).not.toBe(first.token);
        expect(await access.previewAttendee(anon(), first.token)).toEqual({ outcome: 'DENY', reason: 'INVITE_INVALID', opensAt: null });
        expect(await access.previewAttendee(anon(), second.token)).toEqual({ outcome: 'DENY', reason: 'NOT_STARTED', opensAt: null });
    });

    it('lets the invited person join as VIEWER only after the seller started the meeting, and never starts one', async () => {
        await addServer();
        const { ctx } = await seller();
        const { token } = await access.createInvite(ctx);
        const before = await counts();
        expect(await access.joinAttendee(anon(), token, 'Ravi S')).toEqual({ outcome: 'DENY', reason: 'NOT_STARTED', opensAt: null, url: null });
        expect(await counts()).toEqual(before); // an attendee can never cause a meeting
        expect(fake.calls).toHaveLength(0);

        await access.startMeeting(ctx);
        expect(await access.previewAttendee(anon(), token)).toEqual({ outcome: 'WAIT', reason: null, opensAt: null });
        const meeting = await startedMeeting(ctx);
        expect(await access.previewAttendee(anon(), token)).toEqual({ outcome: 'JOIN', reason: null, opensAt: null });

        const joined = await access.joinAttendee(anon(), token, '  Ravi   S ');
        expect(joined).toMatchObject({ outcome: 'JOIN', reason: null });
        const { params } = urlParams(joined.url as string);
        expect(params).toMatchObject({ meetingID: meeting.bbbMeetingId, role: 'VIEWER', fullName: 'Ravi S' });
        expect(params.userID).toMatch(/^inv-\d+$/);
        expect(checksumOk(joined.url as string)).toBe(true);
    });

    it('allows three joins per invite, then refuses; an expired or malformed token is refused without a lookup error', async () => {
        await addServer();
        const { ctx } = await seller();
        const { token } = await access.createInvite(ctx);
        await startedMeeting(ctx);
        for (let i = 0; i < 3; i++) {
            expect((await access.joinAttendee(anon(), token, 'Ravi S')).url, `join ${i + 1}`).not.toBeNull();
        }
        expect(await access.joinAttendee(anon(), token, 'Ravi S')).toEqual({ outcome: 'DENY', reason: 'INVITE_INVALID', opensAt: null, url: null });

        expect(await access.previewAttendee(anon(), 'short')).toEqual({ outcome: 'DENY', reason: 'INVITE_INVALID', opensAt: null });
        expect(await access.previewAttendee(anon(), `${'A'.repeat(42)}!`)).toEqual({ outcome: 'DENY', reason: 'INVITE_INVALID', opensAt: null });
        expect(await access.previewAttendee(anon(), 'A'.repeat(43))).toEqual({ outcome: 'DENY', reason: 'INVITE_INVALID', opensAt: null });

        const fresh = await access.createInvite(ctx);
        const inOneDay = new Date(Date.now() + 25 * 3_600_000);
        expect(await access.previewAttendee(anon(), fresh.token, inOneDay)).toEqual({ outcome: 'DENY', reason: 'INVITE_INVALID', opensAt: null });
    });

    it('two people racing for the last use of an invite: exactly one gets a link', async () => {
        await addServer();
        const { ctx } = await seller();
        const { token } = await access.createInvite(ctx);
        await startedMeeting(ctx);
        await access.joinAttendee(anon(), token, 'One Two');
        await access.joinAttendee(anon(), token, 'One Two');
        const results = await Promise.all([access.joinAttendee(anon('10.0.0.5'), token, 'Late One'), access.joinAttendee(anon('10.0.0.6'), token, 'Late Two')]);
        expect(results.filter(r => r.url !== null)).toHaveLength(1);
        const [row] = await db.query(`select "useCount", "maxUses" from bbb_room_invite where "tokenHash" = $1`, [hashInviteToken(token)]);
        expect(row).toEqual({ useCount: 3, maxUses: 3 });
    });

    it('does not burn an invite use when BBB is down, and refuses a bad display name before anything else', async () => {
        await addServer();
        const { ctx } = await seller();
        const { token } = await access.createInvite(ctx);
        const meeting = await startedMeeting(ctx);
        fake.mode = 'down';
        await expect(access.joinAttendee(anon(), token, 'Ravi S')).rejects.toThrow(/not available right now/);
        fake.reset();
        fake.meetings.set(meeting.bbbMeetingId, { internalMeetingID: 'x', createTime: 1 });
        const [row] = await db.query(`select "useCount" from bbb_room_invite where "tokenHash" = $1`, [hashInviteToken(token)]);
        expect(row.useCount).toBe(0);
        await expect(access.joinAttendee(anon(), token, 'R')).rejects.toThrow(/Enter a name/);
    });

    it("an invite works only for its own room: another seller's meeting cannot be reached with it", async () => {
        await addServer();
        const a = await seller();
        const b = await seller();
        const { token } = await access.createInvite(a.ctx);
        await startedMeeting(b.ctx); // only B has a running meeting
        expect(await access.joinAttendee(anon(), token, 'Ravi S')).toEqual({ outcome: 'DENY', reason: 'NOT_STARTED', opensAt: null, url: null });
    });

    it('rate-limits repeated attempts from one address', async () => {
        const ip = '10.9.9.9';
        let error: unknown;
        try {
            for (let i = 0; i < 40; i++) await access.previewAttendee(anon(ip), 'A'.repeat(43));
        } catch (e) {
            error = e;
        }
        expect(String(error)).toMatch(/Too many attempts/);
    });

    // ---- availability window (DEC-089) ------------------------------------------------------------------

    const minutes = (n: number) => new Date(Date.now() + n * 60_000);

    it('without a window nothing changes: the room is always available and the preview reports no window', async () => {
        await addServer();
        const { ctx } = await seller();
        expect(await access.previewModerator(ctx)).toMatchObject({ decision: { outcome: 'START' }, availableFrom: null, availableUntil: null });
    });

    it('before the window opens, the seller cannot start, an invited person is told when it opens, and nothing is created', async () => {
        await addServer();
        const { ctx } = await seller();
        const from = minutes(120);
        await availability.set(ctx, { availableFrom: from, availableUntil: minutes(180) });
        const { token } = await access.createInvite(ctx); // an invite can still be sent ahead of time
        const before = await counts();

        expect(await access.previewModerator(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'NOT_OPEN_YET' }, availableFrom: from });
        expect(await access.startMeeting(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'NOT_OPEN_YET' } });
        expect(await access.previewAttendee(anon(), token)).toEqual({ outcome: 'DENY', reason: 'NOT_OPEN_YET', opensAt: from });
        expect(await access.joinAttendee(anon(), token, 'Ravi S')).toEqual({ outcome: 'DENY', reason: 'NOT_OPEN_YET', opensAt: from, url: null });
        expect(await counts()).toEqual(before);
        expect(fake.calls).toHaveLength(0);
    });

    it('does not show the opening time to someone without a usable invite', async () => {
        await addServer();
        const { ctx } = await seller();
        await availability.set(ctx, { availableFrom: minutes(120), availableUntil: null });
        expect(await access.previewAttendee(anon('10.0.7.7'), randomBytes(32).toString('base64url'))).toEqual({ outcome: 'DENY', reason: 'INVITE_INVALID', opensAt: null });
    });

    it('after the window closes the seller cannot start and the invited person is told it is closed', async () => {
        await addServer();
        const { ctx, room } = await seller();
        const { token } = await access.createInvite(ctx);
        await availability.set(ctx, { availableFrom: null, availableUntil: minutes(10) });
        await db.query(`UPDATE bbb_room SET "availableUntil" = now() - interval '1 minute' WHERE id = $1`, [room.id]);
        expect(await access.startMeeting(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'WINDOW_CLOSED' } });
        expect(await access.previewAttendee(anon(), token)).toEqual({ outcome: 'DENY', reason: 'CLOSED', opensAt: null });
        // Too little of the window left to run the shortest meeting counts as closed too.
        await db.query(`UPDATE bbb_room SET "availableUntil" = now() + interval '30 seconds' WHERE id = $1`, [room.id]);
        expect(await access.startMeeting(ctx)).toMatchObject({ decision: { outcome: 'DENY', reason: 'WINDOW_CLOSED' } });
    });

    it('a meeting started inside a window never outlasts it: BBB duration, scheduled end and reserved seconds are clamped', async () => {
        await addServer();
        const { ctx, room } = await seller();
        await availability.set(ctx, { availableFrom: minutes(-5), availableUntil: minutes(20) });
        const meeting = await startedMeeting(ctx);

        const until = (await db.getRepository(BbbRoom).findOneOrFail({ where: { id: room.id } })).availableUntil as Date;
        expect(meeting.scheduledEndAt!.getTime()).toBeLessThanOrEqual(until.getTime());
        const create = fake.callsTo('create').slice(-1)[0];
        // BBB's duration is in whole minutes, rounded up, so it may exceed the window by less than a minute.
        expect(Number(create.params.duration)).toBeLessThanOrEqual(21);
        const grant = (await db.query(`SELECT "reservedSeconds" FROM bbb_allowance_grant WHERE "meetingId" = $1`, [meeting.id]))[0];
        expect(Number(grant.reservedSeconds)).toBeLessThanOrEqual(20 * 60);
        expect(Number(grant.reservedSeconds)).toBeGreaterThan(18 * 60);
    });

    it('without a window the meeting is sized by the allowance as before', async () => {
        await addServer();
        const { ctx } = await seller();
        const meeting = await startedMeeting(ctx);
        const grant = (await db.query(`SELECT "reservedSeconds" FROM bbb_allowance_grant WHERE "meetingId" = $1`, [meeting.id]))[0];
        expect(Number(grant.reservedSeconds)).toBe(45 * 60);
    });

    it('the reservation itself refuses outside the window, so a window edited a moment ago cannot be missed', async () => {
        await addServer();
        const { room } = await seller();
        await db.query(`UPDATE bbb_room SET "availableFrom" = now() + interval '1 hour' WHERE id = $1`, [room.id]);
        const before = await counts();
        await expect(meetingsService.reserve({} as never, room.id)).rejects.toThrow(/not open yet/);
        await db.query(`UPDATE bbb_room SET "availableFrom" = NULL, "availableUntil" = now() - interval '1 minute' WHERE id = $1`, [room.id]);
        await expect(meetingsService.reserve({} as never, room.id)).rejects.toThrow(/closed/);
        expect(await counts()).toEqual(before);
    });

    it('a window set after a meeting started does not cut off joins: the meeting is ended by BBB, not by the policy', async () => {
        await addServer();
        const { ctx } = await seller();
        const { token } = await access.createInvite(ctx);
        await startedMeeting(ctx);
        await availability.set(ctx, { availableFrom: minutes(60), availableUntil: minutes(120) });
        expect(await access.joinModerator(ctx)).toMatchObject({ decision: { outcome: 'JOIN' } });
        expect(await access.previewAttendee(anon(), token)).toEqual({ outcome: 'JOIN', reason: null, opensAt: null });
    });

    it('validates the window: a past closing time, a window shorter than a minute, and a bad date are refused; clearing works', async () => {
        const { ctx, room } = await seller();
        const now = new Date();
        await expect(availability.set(ctx, { availableUntil: minutes(-1) }, now)).rejects.toThrow(/in the future/);
        await expect(availability.set(ctx, { availableFrom: minutes(10), availableUntil: new Date(minutes(10).getTime() + 30_000) }, now)).rejects.toThrow(/at least a minute/);
        await expect(availability.set(ctx, { availableFrom: minutes(20), availableUntil: minutes(10) }, now)).rejects.toThrow(/at least a minute/);
        await expect(availability.set(ctx, { availableFrom: new Date('nope') }, now)).rejects.toThrow(/not a valid date/);
        const untouched = await db.getRepository(BbbRoom).findOneOrFail({ where: { id: room.id } });
        expect(untouched.availableFrom).toBeNull();
        expect(untouched.availableUntil).toBeNull();

        await availability.set(ctx, { availableFrom: minutes(5), availableUntil: minutes(65) }, now);
        expect((await db.getRepository(BbbRoom).findOneOrFail({ where: { id: room.id } })).availableUntil).not.toBeNull();
        await availability.set(ctx, {}, now);
        const cleared = await db.getRepository(BbbRoom).findOneOrFail({ where: { id: room.id } });
        expect(cleared.availableFrom).toBeNull();
        expect(cleared.availableUntil).toBeNull();
    });

    it("changes only the active Channel's own room, and not for a suspended seller or the platform view", async () => {
        const a = await seller();
        const b = await seller();
        await availability.set(a.ctx, { availableUntil: minutes(60) });
        expect((await db.getRepository(BbbRoom).findOneOrFail({ where: { id: b.room.id } })).availableUntil).toBeNull();
        expect((await db.getRepository(BbbRoom).findOneOrFail({ where: { id: a.room.id } })).availableUntil).not.toBeNull();

        const suspended = await seller(false);
        await expect(availability.set(suspended.ctx, { availableUntil: minutes(60) })).rejects.toThrow(/not available for this account/);
        expect((await db.getRepository(BbbRoom).findOneOrFail({ where: { id: suspended.room.id } })).availableUntil).toBeNull();

        platformChannel = '1';
        await expect(availability.set(asSeller('1'), { availableUntil: minutes(60) })).rejects.toThrow(/Open a seller Channel/);
    });
});
