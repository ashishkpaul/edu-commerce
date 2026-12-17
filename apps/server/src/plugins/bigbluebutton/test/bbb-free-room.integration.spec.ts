import { randomBytes } from 'crypto';
import { readdirSync } from 'fs';
import { join } from 'path';

import { AutoIncrementIdStrategy, RequestContext } from '@vendure/core';
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DataSource, MigrationInterface } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { istDayKey } from '../allowance/ist-calendar';
import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import { BbbAllowanceExhaustedError, BbbNoServerAvailableError } from '../bbb-errors';
import { BbbMeetingReservedEvent } from '../bbb-events';
import { resolveBigBlueButtonOptions } from '../bigbluebutton.options';
import { BbbApiClient } from '../client/bbb-api.client';
import { BbbAllowanceGrant } from '../entities/bbb-allowance-grant.entity';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbServer } from '../entities/bbb-server.entity';
import { BbbUsageAdjustment } from '../entities/bbb-usage-adjustment.entity';
import { BbbUsageKind, BbbUsageLedgerEntry } from '../entities/bbb-usage-ledger-entry.entity';
import { BbbFreeMeetingService } from '../provisioning/bbb-free-meeting.service';
import { BbbFreeRoomService } from '../provisioning/bbb-free-room.service';
import { BbbMeetingProvisionerService } from '../provisioning/bbb-meeting-provisioner.service';
import { BbbSecretCipherService } from '../services/bbb-secret-cipher.service';
import { BbbServerService } from '../services/bbb-server.service';
import { BbbStateService } from '../services/bbb-state.service';
import { FakeBbbServer } from './fake-bbb-server';

/**
 * End to end on PostgreSQL for the free room (Tasks 14.2 and 14.3): the room, the reservation and its lock, the
 * allowance and ledger, and the worker that creates the meeting on a fake BBB server. Needs
 * `BBB_TEST_PG_ADMIN_URL` (or `REVIEWS_TEST_PG_ADMIN_URL`); skipped without it.
 */
const adminUrl = process.env.BBB_TEST_PG_ADMIN_URL ?? process.env.REVIEWS_TEST_PG_ADMIN_URL;
const dbName = `bbb_room_it_${randomBytes(4).toString('hex')}`;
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
let caps = { dailySeconds: 45 * 60, monthlySeconds: 600 * 60 };
let events: unknown[] = [];
let channelSeq = 1000;

/** The pieces of TransactionalConnection these services use, over a plain TypeORM DataSource. */
const connection = {
    getRepository: (ctx: { manager?: DataSource['manager'] } | undefined, entity: never) => (ctx?.manager ?? db.manager).getRepository(entity),
    withTransaction: async (ctx: { manager?: unknown }, work: (c: unknown) => Promise<unknown>) =>
        ctx?.manager ? work(ctx) : db.transaction(manager => work({ manager })),
    rawConnection: undefined,
};
const ctx = {} as RequestContext;
const options = resolveBigBlueButtonOptions({ serverSecretEncryptionKey: KEY, allowInsecureServerUrls: true, requestTimeoutMs: 1500, maxCreateAttempts: 3 });

let servers: BbbServerService;
let allowance: BbbAllowanceService;
let freeRooms: BbbFreeRoomService;
let meetingsSvc: BbbFreeMeetingService;
let provisioner: BbbMeetingProvisionerService;
let enqueued: string[] = [];

async function newChannelRoom() {
    return freeRooms.ensureFreeRoom(ctx, ++channelSeq as never);
}
async function addServer(enabled = true) {
    return servers.create(ctx, { name: `bbb-${randomBytes(3).toString('hex')}`, apiUrl: fake.apiUrl, secret: SECRET, enabled });
}
async function reserve(roomId: unknown, now?: Date) {
    return meetingsSvc.reserve(ctx, roomId as never, now);
}
const NOW = new Date('2026-12-16T05:00:00Z'); // 10:30 in India

describe.skipIf(!adminUrl)('BBB free room on PostgreSQL', () => {
    beforeAll(async () => {
        const entities = [BbbServer, BbbRoom, BbbMeeting, BbbAllowanceGrant, BbbUsageLedgerEntry, BbbUsageAdjustment];
        setEntityIdStrategy(new AutoIncrementIdStrategy(), entities as never);
        admin = await new DataSource({ type: 'postgres', url: adminUrl }).initialize();
        await admin.query(`CREATE DATABASE "${dbName}"`);
        const url = new URL(adminUrl as string);
        url.pathname = `/${dbName}`;
        db = await new DataSource({ type: 'postgres', url: url.toString(), migrations: await loadMigrations(), entities }).initialize();
        await db.runMigrations({ transaction: 'each' });
        await fake.start();

        const cipher = new BbbSecretCipherService(options);
        servers = new BbbServerService(connection as never, cipher, options);
        const quotas = { capsFor: async () => caps } as never;
        allowance = new BbbAllowanceService(connection as never, quotas);
        const state = new BbbStateService(connection as never);
        freeRooms = new BbbFreeRoomService(connection as never);
        const eventBus = { publish: async (e: unknown) => void events.push(e) } as never;
        meetingsSvc = new BbbFreeMeetingService(connection as never, allowance, servers, state, eventBus, options);
        provisioner = new BbbMeetingProvisionerService(
            connection as never,
            {} as never,
            eventBus,
            { create: async () => ctx } as never,
            servers,
            new BbbApiClient(options),
            state,
            allowance,
            options,
        );
        provisioner.enqueue = async (id: unknown) => void enqueued.push(String(id));
    }, 120_000);

    afterAll(async () => {
        await fake.stop();
        if (db?.isInitialized) await db.destroy();
        if (admin?.isInitialized) {
            await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
            await admin.destroy();
        }
    });

    beforeEach(async () => {
        fake.reset();
        events = [];
        enqueued = [];
        caps = { dailySeconds: 45 * 60, monthlySeconds: 600 * 60 };
        await db.query(`UPDATE bbb_server SET enabled = false`);
    });

    // ---- Task 14.2: the free room ------------------------------------------------------------------------

    it('creates one free room per Channel, in the IDLE state, and calling again returns the same room', async () => {
        const first = await newChannelRoom();
        expect(first).toMatchObject({ kind: 'FREE', state: 'IDLE', version: 1, name: 'Free room' });
        expect(first.roomUid).toMatch(/^r[0-9a-f]{24}$/);
        const again = await freeRooms.ensureFreeRoom(ctx, first.channelId);
        expect(again.id).toBe(first.id);
    });

    it('eight concurrent requests for one Channel produce exactly one room', async () => {
        const channelId = ++channelSeq;
        const rooms = await Promise.all(Array.from({ length: 8 }, () => freeRooms.ensureFreeRoom(ctx, channelId as never)));
        expect(new Set(rooms.map(r => String(r.id))).size).toBe(1);
        const [{ count }] = await db.query(`select count(*)::int as count from bbb_room where "channelId" = $1`, [channelId]);
        expect(count).toBe(1);
    });

    // ---- Task 14.3: reservation and allowance ------------------------------------------------------------

    it('reserves a meeting: PENDING meeting, grant for the full daily allowance, room PROVISIONING, one event', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting, room: moved, created } = await reserve(room.id, NOW);
        expect(created).toBe(true);
        expect(meeting).toMatchObject({ state: 'PENDING', roomId: room.id, channelId: room.channelId });
        expect(meeting.serverId).not.toBeNull();
        expect(meeting.bbbMeetingId.startsWith(room.roomUid)).toBe(true);
        expect(moved).toMatchObject({ state: 'PROVISIONING', version: 2 });
        // duration = 45 min + 300 s grace + 60 s poll + 120 s buffer
        expect(meeting.scheduledEndAt?.getTime()).toBe(NOW.getTime() + (2700 + 300 + 60 + 120) * 1000);
        const [grant] = await db.query(`select * from bbb_allowance_grant where "meetingId" = $1`, [meeting.id]);
        expect(grant).toMatchObject({ reservedSeconds: 2700, dayKey: '2026-12-16', monthKey: '2026-12' });
        expect(events).toHaveLength(1);
        expect(events[0]).toBeInstanceOf(BbbMeetingReservedEvent);
        expect((events[0] as BbbMeetingReservedEvent).meetingId).toBe(meeting.id);
    });

    it('a second request while a meeting is open joins that meeting: no new meeting, grant or event', async () => {
        await addServer();
        const room = await newChannelRoom();
        const first = await reserve(room.id, NOW);
        const second = await reserve(room.id, NOW);
        expect(second.created).toBe(false);
        expect(second.meeting.id).toBe(first.meeting.id);
        expect(events).toHaveLength(1);
        const [{ count }] = await db.query(`select count(*)::int as count from bbb_allowance_grant where "channelId" = $1`, [room.channelId]);
        expect(count).toBe(1);
    });

    it('eight concurrent reservations of one room produce one meeting and one reservation', async () => {
        await addServer();
        const room = await newChannelRoom();
        const results = await Promise.all(Array.from({ length: 8 }, () => reserve(room.id, NOW)));
        expect(results.filter(r => r.created)).toHaveLength(1);
        expect(new Set(results.map(r => String(r.meeting.id))).size).toBe(1);
        const [{ meetings }] = await db.query(`select count(*)::int as meetings from bbb_meeting where "roomId" = $1`, [room.id]);
        const [{ grants }] = await db.query(`select count(*)::int as grants from bbb_allowance_grant where "channelId" = $1`, [room.channelId]);
        expect([meetings, grants]).toEqual([1, 1]);
        expect(events).toHaveLength(1);
    });

    it('with no enabled server it fails closed and leaves nothing behind', async () => {
        const room = await newChannelRoom();
        await expect(reserve(room.id, NOW)).rejects.toBeInstanceOf(BbbNoServerAvailableError);
        const [row] = await db.query(`select state, version from bbb_room where id = $1`, [room.id]);
        expect(row).toEqual({ state: 'IDLE', version: 1 });
        const [{ count }] = await db.query(`select count(*)::int as count from bbb_meeting where "roomId" = $1`, [room.id]);
        expect(count).toBe(0);
        expect(events).toHaveLength(0);
    });

    it('an exhausted allowance denies a new meeting and changes nothing', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, NOW);
        await allowance.appendUsage(ctx, { meetingId: meeting.id, kind: BbbUsageKind.MEETING_SECONDS, seconds: 2700, source: 'COMPLETION' });
        await db.query(`UPDATE bbb_meeting SET state='COMPLETED' WHERE id=$1`, [meeting.id]);
        await db.query(`UPDATE bbb_room SET state='IDLE' WHERE id=$1`, [room.id]);
        events = [];
        await expect(reserve(room.id, NOW)).rejects.toBeInstanceOf(BbbAllowanceExhaustedError);
        expect(events).toHaveLength(0);
        const [{ count }] = await db.query(`select count(*)::int as count from bbb_meeting where "roomId" = $1`, [room.id]);
        expect(count).toBe(1);
    });

    async function finishMeeting(roomId: unknown, meetingId: unknown, seconds: number) {
        await allowance.appendUsage(ctx, { meetingId: meetingId as never, kind: BbbUsageKind.MEETING_SECONDS, seconds, source: 'COMPLETION' });
        await db.query(`UPDATE bbb_meeting SET state='COMPLETED' WHERE id=$1`, [meetingId]);
        await db.query(`UPDATE bbb_room SET state='IDLE' WHERE id=$1`, [roomId]);
    }

    it('time already used today reduces what the next meeting may use', async () => {
        await addServer();
        const room = await newChannelRoom();
        const first = await reserve(room.id, NOW);
        await finishMeeting(room.id, first.meeting.id, 20 * 60);
        const second = await reserve(room.id, NOW);
        const [grant] = await db.query(`select "reservedSeconds" from bbb_allowance_grant where "meetingId" = $1`, [second.meeting.id]);
        expect(grant.reservedSeconds).toBe(25 * 60);
    });

    it('a reservation that is not settled yet counts in full against the allowance', async () => {
        await addServer();
        const room = await newChannelRoom();
        await reserve(room.id, NOW);
        const status = await allowance.status(ctx, room.channelId, NOW);
        expect(status).toMatchObject({ usedTodaySeconds: 2700, allowedSeconds: 0 });
    });

    it('less than a minute left is treated as exhausted', async () => {
        await addServer();
        const room = await newChannelRoom();
        const first = await reserve(room.id, NOW);
        await finishMeeting(room.id, first.meeting.id, 2700 - 59);
        await expect(reserve(room.id, NOW)).rejects.toBeInstanceOf(BbbAllowanceExhaustedError);
    });

    it('the allowance resets at the Asia/Kolkata midnight', async () => {
        await addServer();
        const room = await newChannelRoom();
        const lateEvening = new Date('2026-12-16T18:29:00Z'); // 23:59 in India
        const first = await reserve(room.id, lateEvening);
        await finishMeeting(room.id, first.meeting.id, 2700);
        await expect(reserve(room.id, new Date('2026-12-16T18:29:30Z'))).rejects.toBeInstanceOf(BbbAllowanceExhaustedError);
        const nextDay = await reserve(room.id, new Date('2026-12-16T18:31:00Z')); // 00:01 next day in India
        const [grant] = await db.query(`select "dayKey", "reservedSeconds" from bbb_allowance_grant where "meetingId" = $1`, [nextDay.meeting.id]);
        expect(grant).toEqual({ dayKey: '2026-12-17', reservedSeconds: 2700 });
    });

    it('the monthly budget caps a day even when the daily allowance is not used up', async () => {
        await addServer();
        caps = { dailySeconds: 45 * 60, monthlySeconds: 60 * 60 };
        const room = await newChannelRoom();
        const day1 = await reserve(room.id, new Date('2026-12-10T05:00:00Z'));
        await finishMeeting(room.id, day1.meeting.id, 45 * 60);
        const day2 = await reserve(room.id, new Date('2026-12-11T05:00:00Z'));
        const [grant] = await db.query(`select "reservedSeconds" from bbb_allowance_grant where "meetingId" = $1`, [day2.meeting.id]);
        expect(grant.reservedSeconds).toBe(15 * 60);
    });

    it('a cap of zero closes the room', async () => {
        await addServer();
        caps = { dailySeconds: 0, monthlySeconds: 600 * 60 };
        const room = await newChannelRoom();
        await expect(reserve(room.id, NOW)).rejects.toBeInstanceOf(BbbAllowanceExhaustedError);
    });

    it('one Channel using its allowance does not affect another', async () => {
        await addServer();
        const roomA = await newChannelRoom();
        const roomB = await newChannelRoom();
        const a = await reserve(roomA.id, NOW);
        await finishMeeting(roomA.id, a.meeting.id, 2700);
        const b = await reserve(roomB.id, NOW);
        expect(b.created).toBe(true);
    });

    it('appendUsage is idempotent, and the first writer wins (release then completion changes nothing)', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, NOW);
        const input = { meetingId: meeting.id, kind: BbbUsageKind.MEETING_SECONDS, seconds: 600, source: 'COMPLETION' as const };
        expect(await allowance.appendUsage(ctx, input)).toBe(true);
        expect(await allowance.appendUsage(ctx, input)).toBe(false);
        expect(await allowance.releaseReservation(ctx, meeting.id)).toBe(false);
        const rows = await db.query(`select seconds, source from bbb_usage_ledger where "meetingId" = $1`, [meeting.id]);
        expect(rows).toEqual([{ seconds: 600, source: 'COMPLETION' }]);
    });

    it('records moderator and attendee time as separate rows that do not count against the allowance', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, NOW);
        await allowance.appendUsage(ctx, { meetingId: meeting.id, kind: BbbUsageKind.MEETING_SECONDS, seconds: 600, source: 'COMPLETION' });
        await allowance.appendUsage(ctx, { meetingId: meeting.id, kind: BbbUsageKind.MODERATOR_SECONDS, seconds: 600, source: 'COMPLETION' });
        await allowance.appendUsage(ctx, { meetingId: meeting.id, kind: BbbUsageKind.ATTENDEE_SECONDS, seconds: 540, source: 'COMPLETION' });
        const status = await allowance.status(ctx, room.channelId, NOW);
        expect(status.usedTodaySeconds).toBe(600);
    });

    it('a meeting that was never reserved records no usage', async () => {
        expect(await allowance.appendUsage(ctx, { meetingId: 999_999 as never, kind: BbbUsageKind.MEETING_SECONDS, seconds: 60, source: 'COMPLETION' })).toBe(false);
    });

    it('an adjustment credits or adds time without touching the original rows', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, NOW);
        await finishMeeting(room.id, meeting.id, 2700);
        expect((await allowance.status(ctx, room.channelId, NOW)).allowedSeconds).toBe(0);
        await allowance.adjust(ctx, { channelId: room.channelId, meetingId: meeting.id, dayKey: istDayKey(NOW), deltaSeconds: -600, reason: 'Server fault, 10 minutes lost' });
        expect((await allowance.status(ctx, room.channelId, NOW)).allowedSeconds).toBe(600);
        const [{ seconds }] = await db.query(`select seconds from bbb_usage_ledger where "meetingId" = $1`, [meeting.id]);
        expect(seconds).toBe(2700);
        await expect(allowance.adjust(ctx, { channelId: room.channelId, dayKey: '2026-12-16', deltaSeconds: 0, reason: 'x' })).rejects.toThrow('non-zero');
        await expect(allowance.adjust(ctx, { channelId: room.channelId, dayKey: 'yesterday', deltaSeconds: 5, reason: 'x' })).rejects.toThrow('YYYY-MM-DD');
        await expect(allowance.adjust(ctx, { channelId: room.channelId, dayKey: '2026-12-16', deltaSeconds: 5, reason: '  ' })).rejects.toThrow('reason');
    });

    // ---- Task 14.2: the worker that creates the meeting ----------------------------------------------------

    it('provisioning creates the meeting on BBB with the free-room settings and moves meeting and room to ACTIVE', async () => {
        const server = await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, new Date());
        expect(await provisioner.provision(meeting.id)).toBe('activated');
        const [m] = await db.query(`select state, "internalMeetingId", "startedAt", "attemptCount", version from bbb_meeting where id = $1`, [meeting.id]);
        expect(m).toMatchObject({ state: 'ACTIVE', internalMeetingId: 'internal-1', attemptCount: 1 });
        expect(m.startedAt).not.toBeNull();
        const [r] = await db.query(`select state from bbb_room where id = $1`, [room.id]);
        expect(r.state).toBe('ACTIVE');
        const sent = fake.callsTo('create');
        expect(sent).toHaveLength(1);
        expect(sent[0].params).toMatchObject({ meetingID: meeting.bbbMeetingId, record: 'false', maxParticipants: '2', name: 'Free room' });
        expect(Number(sent[0].params.duration)).toBeGreaterThanOrEqual(51);
        expect(Number(sent[0].params.duration)).toBeLessThanOrEqual(53);
        expect(server.hasSecret).toBe(true);
    });

    it('running the job again for an ACTIVE meeting does nothing', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, new Date());
        await provisioner.provision(meeting.id);
        expect(await provisioner.provision(meeting.id)).toBe('skipped');
        expect(fake.callsTo('create')).toHaveLength(1);
    });

    it('two workers on one meeting create it once', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, new Date());
        const outcomes = await Promise.all([provisioner.provision(meeting.id), provisioner.provision(meeting.id)]);
        expect(outcomes.filter(o => o === 'activated')).toHaveLength(1);
        expect(fake.meetings.size).toBe(1);
    });

    it('a refusal from BBB fails the meeting and room for good and gives the reserved time back', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, new Date());
        fake.mode = 'refuse';
        expect(await provisioner.provision(meeting.id)).toBe('failed');
        const [m] = await db.query(`select state, "lastError" from bbb_meeting where id = $1`, [meeting.id]);
        expect(m.state).toBe('FAILED');
        expect(m.lastError).toContain('invalidParameter');
        const [r] = await db.query(`select state, "failureCount" from bbb_room where id = $1`, [room.id]);
        expect(r).toEqual({ state: 'FAILED', failureCount: 1 });
        expect((await allowance.status(ctx, room.channelId, new Date())).allowedSeconds).toBe(2700);
        // The room can be reserved again straight away.
        fake.mode = 'ok';
        const retry = await reserve(room.id, new Date());
        expect(retry.created).toBe(true);
    });

    it('while BBB is down the job asks to be retried, nothing is created, and the meeting stays PROVISIONING', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, new Date());
        fake.mode = 'down';
        await expect(provisioner.provision(meeting.id)).rejects.toThrow('BBB');
        const [m] = await db.query(`select state, "attemptCount" from bbb_meeting where id = $1`, [meeting.id]);
        expect(m).toEqual({ state: 'PROVISIONING', attemptCount: 1 });
        // BBB is back: the retry resumes the same meeting.
        fake.mode = 'ok';
        expect(await provisioner.provision(meeting.id)).toBe('activated');
        expect(fake.meetings.size).toBe(1);
    });

    it('after the last attempt it fails the meeting and releases the reservation', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, new Date());
        fake.mode = 'down';
        await expect(provisioner.provision(meeting.id)).rejects.toThrow();
        await expect(provisioner.provision(meeting.id)).rejects.toThrow();
        expect(await provisioner.provision(meeting.id)).toBe('failed');
        const [m] = await db.query(`select state from bbb_meeting where id = $1`, [meeting.id]);
        expect(m.state).toBe('FAILED');
        expect((await allowance.status(ctx, room.channelId, new Date())).allowedSeconds).toBe(2700);
    });

    it('a create whose answer was lost is found with getMeetingInfo and never created twice', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, new Date());
        // The create reaches BBB and the meeting exists, but the connection is dropped before the answer.
        fake.mode = 'drop-after-create';
        expect(await provisioner.provision(meeting.id)).toBe('activated');
        expect(fake.callsTo('create')).toHaveLength(1);
        expect(fake.callsTo('getMeetingInfo')).toHaveLength(1);
        expect(fake.meetings.size).toBe(1);
        const [m] = await db.query(`select state, "internalMeetingId" from bbb_meeting where id = $1`, [meeting.id]);
        expect(m).toEqual({ state: 'ACTIVE', internalMeetingId: 'internal-1' });
    });

    // ---- recovery --------------------------------------------------------------------------------------------

    it('recovery requeues a meeting stuck in PENDING and releases a failed meeting that was never settled', async () => {
        await addServer();
        const stuckRoom = await newChannelRoom();
        const stuck = await reserve(stuckRoom.id, new Date());
        const failedRoom = await newChannelRoom();
        const failed = await reserve(failedRoom.id, new Date());
        await db.query(`UPDATE bbb_meeting SET state = 'FAILED' WHERE id = $1`, [failed.meeting.id]);
        await db.query(`UPDATE bbb_meeting SET "createdAt" = now() - interval '5 minutes' WHERE id = $1`, [stuck.meeting.id]);

        const result = await provisioner.recover(ctx);
        expect(result.requeued).toBeGreaterThanOrEqual(1);
        expect(enqueued).toContain(String(stuck.meeting.id));
        expect(enqueued).not.toContain(String(failed.meeting.id));
        expect(result.released).toBeGreaterThanOrEqual(1);
        const [{ count }] = await db.query(`select count(*)::int as count from bbb_usage_ledger where "meetingId" = $1 and source = 'RELEASE'`, [failed.meeting.id]);
        expect(count).toBe(1);
        // Running it again releases nothing new.
        const again = await provisioner.recover(ctx);
        expect(again.released).toBe(0);
    });

    it('recovery leaves a fresh PENDING meeting alone', async () => {
        await addServer();
        const room = await newChannelRoom();
        const { meeting } = await reserve(room.id, new Date());
        await provisioner.recover(ctx);
        expect(enqueued).not.toContain(String(meeting.id));
    });
});
