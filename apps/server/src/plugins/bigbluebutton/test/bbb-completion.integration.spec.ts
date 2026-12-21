import { randomBytes } from 'crypto';
import { readdirSync } from 'fs';
import { join } from 'path';

import { AutoIncrementIdStrategy, Logger, RequestContext } from '@vendure/core';
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DataSource, MigrationInterface } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { BbbMeetingCompletedEvent } from '../bbb-events';
import { resolveBigBlueButtonOptions } from '../bigbluebutton.options';
import { bbbCallbackToken } from '../callback/bbb-callback-token';
import { BbbCallbackService } from '../callback/bbb-callback.service';
import { BbbApiClient } from '../client/bbb-api.client';
import { BbbMeetingCompletionService } from '../completion/bbb-meeting-completion.service';
import { BbbReconciliationService } from '../completion/bbb-reconciliation.service';
import { BbbAllowanceGrant } from '../entities/bbb-allowance-grant.entity';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbRoomInvite } from '../entities/bbb-room-invite.entity';
import { BbbServer } from '../entities/bbb-server.entity';
import { BbbUsageAdjustment } from '../entities/bbb-usage-adjustment.entity';
import { BbbUsageLedgerEntry } from '../entities/bbb-usage-ledger-entry.entity';
import { BbbWebhookInbox } from '../entities/bbb-webhook-inbox.entity';
import { BbbFreeMeetingService } from '../provisioning/bbb-free-meeting.service';
import { BbbFreeRoomService } from '../provisioning/bbb-free-room.service';
import { BbbMeetingProvisionerService } from '../provisioning/bbb-meeting-provisioner.service';
import { BbbSecretCipherService } from '../services/bbb-secret-cipher.service';
import { BbbServerService } from '../services/bbb-server.service';
import { BbbStateService } from '../services/bbb-state.service';
import { FakeBbbServer } from './fake-bbb-server';

/**
 * Task 14.5 on PostgreSQL with a fake BBB server: the one completion function, the signed end callback with its
 * inbox, and the reconciliation job. Needs `BBB_TEST_PG_ADMIN_URL` (or `REVIEWS_TEST_PG_ADMIN_URL`); skipped without it.
 */
const adminUrl = process.env.BBB_TEST_PG_ADMIN_URL ?? process.env.REVIEWS_TEST_PG_ADMIN_URL;
const dbName = `bbb_done_it_${randomBytes(4).toString('hex')}`;
const MIGRATIONS_DIR = join(__dirname, '../../../migrations');
const SECRET = 'a-long-shared-secret-for-the-fake-bbb';
const KEY = 'k'.repeat(40);
const CALLBACK_BASE = 'https://api.example.test';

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
let channelSeq = 7000;
const published: unknown[] = [];

const connection = {
    getRepository: (ctx: { manager?: DataSource['manager'] } | undefined, entity: never) => (ctx?.manager ?? db.manager).getRepository(entity),
    withTransaction: async (ctx: { manager?: unknown }, work: (c: unknown) => Promise<unknown>) =>
        ctx?.manager ? work(ctx) : db.transaction(manager => work({ manager })),
    rawConnection: undefined,
};
const options = resolveBigBlueButtonOptions({
    serverSecretEncryptionKey: KEY,
    allowInsecureServerUrls: true,
    requestTimeoutMs: 1500,
    maxCreateAttempts: 3,
    callbackBaseUrl: `${CALLBACK_BASE}/`,
});
const ctx = {} as RequestContext;

let servers: BbbServerService;
let freeRooms: BbbFreeRoomService;
let provisioner: BbbMeetingProvisionerService;
let reserveSvc: BbbFreeMeetingService;
let allowance: BbbAllowanceService;
let completion: BbbMeetingCompletionService;
let callbacks: BbbCallbackService;
let reconciler: BbbReconciliationService;
let failNextCompletion = false;

async function addServer() {
    await db.query(`UPDATE bbb_server SET enabled = false`);
    return servers.create({} as never, { name: `bbb-${randomBytes(3).toString('hex')}`, apiUrl: fake.apiUrl, secret: SECRET, enabled: true });
}

/** A seller room with a meeting that is ACTIVE on the fake server and started `ranSeconds` ago. */
async function activeMeeting(ranSeconds = 600) {
    const room = await freeRooms.ensureFreeRoom({} as never, ++channelSeq as never);
    const { meeting } = await reserveSvc.reserve(ctx, room.id);
    await provisioner.provision(meeting.id);
    // Written from the process clock, as the provisioner does, not from the database clock.
    await db.query(`UPDATE bbb_meeting SET "startedAt" = $2 WHERE id = $1`, [meeting.id, new Date(Date.now() - ranSeconds * 1000)]);
    return { room, meeting: (await db.getRepository(BbbMeeting).findOneOrFail({ where: { id: meeting.id } })) as BbbMeeting };
}
const meetingOf = (id: unknown) => db.getRepository(BbbMeeting).findOneOrFail({ where: { id: id as never } }) as Promise<BbbMeeting>;
const roomOf = (id: unknown) => db.getRepository(BbbRoom).findOneOrFail({ where: { id: id as never } }) as Promise<BbbRoom>;
const ledgerRows = async (meetingId: unknown) => db.query(`select kind, seconds, source from bbb_usage_ledger where "meetingId" = $1`, [meetingId]);
const usedToday = async (channelId: unknown) => (await allowance.status(ctx, channelId as never)).usedTodaySeconds;
const inboxRows = async () => db.query(`select "bbbMeetingId", status, attempts from bbb_webhook_inbox order by id`);

describe.skipIf(!adminUrl)('BBB completion, end callback and reconciliation on PostgreSQL', () => {
    beforeAll(async () => {
        const entities = [BbbServer, BbbRoom, BbbRoomInvite, BbbMeeting, BbbAllowanceGrant, BbbUsageLedgerEntry, BbbUsageAdjustment, BbbWebhookInbox];
        setEntityIdStrategy(new AutoIncrementIdStrategy(), entities as never);
        admin = await new DataSource({ type: 'postgres', url: adminUrl }).initialize();
        await admin.query(`CREATE DATABASE "${dbName}"`);
        // The database clock deliberately runs in a time zone far from this process's, as it can in a deployment.
        // Every `createdAt` default then differs from the process clock by hours; the code must not depend on it.
        await admin.query(`ALTER DATABASE "${dbName}" SET timezone = 'Pacific/Kiritimati'`);
        const url = new URL(adminUrl as string);
        url.pathname = `/${dbName}`;
        db = await new DataSource({ type: 'postgres', url: url.toString(), migrations: await loadMigrations(), entities }).initialize();
        await db.runMigrations({ transaction: 'each' });
        await fake.start();

        servers = new BbbServerService(connection as never, new BbbSecretCipherService(options), options);
        allowance = new BbbAllowanceService(connection as never, { capsFor: async () => ({ dailySeconds: 45 * 60, monthlySeconds: 600 * 60 }) } as never);
        const state = new BbbStateService(connection as never);
        freeRooms = new BbbFreeRoomService(connection as never);
        const eventBus = { publish: async (event: unknown) => void published.push(event) } as never;
        reserveSvc = new BbbFreeMeetingService(connection as never, allowance, servers, state, eventBus, options);
        const client = new BbbApiClient(options);
        provisioner = new BbbMeetingProvisionerService(connection as never, {} as never, eventBus, { create: async () => ({}) } as never, servers, client, state, allowance, options);
        completion = new BbbMeetingCompletionService(connection as never, allowance, state, eventBus);
        const flaky = {
            complete: (...args: Parameters<BbbMeetingCompletionService['complete']>) => {
                if (failNextCompletion) {
                    failNextCompletion = false;
                    return Promise.reject(new Error('database went away'));
                }
                return completion.complete(...args);
            },
        };
        callbacks = new BbbCallbackService(connection as never, { create: async () => ({}) } as never, servers, flaky as never);
        reconciler = new BbbReconciliationService(connection as never, servers, client, completion, options);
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
        published.length = 0;
        failNextCompletion = false;
        await db.query(`DELETE FROM bbb_webhook_inbox`);
        await addServer();
    });

    // ---- the one completion function ---------------------------------------------------------------------

    it('completes once: bills the time that ran, frees the room, and a second run changes nothing', async () => {
        const { room, meeting } = await activeMeeting(600);
        expect(await usedToday(room.channelId)).toBe(2700); // the reservation counts until the meeting is settled

        const first = await completion.complete(ctx, meeting.id, { endedAt: new Date(), source: 'WEBHOOK' });
        expect(first.completed).toBe(true);
        expect(first.billedSeconds).toBeGreaterThanOrEqual(600);
        expect(first.billedSeconds).toBeLessThan(605);
        const done = await meetingOf(meeting.id);
        expect(done.state).toBe('COMPLETED');
        expect(done.endedAt).not.toBeNull();
        expect((await roomOf(room.id)).state).toBe('IDLE');
        const used = await usedToday(room.channelId);
        expect(used).toBe(first.billedSeconds); // the unused time went back to the allowance
        expect(await ledgerRows(meeting.id)).toEqual([{ kind: 'MEETING_SECONDS', seconds: first.billedSeconds, source: 'COMPLETION' }]);
        expect(published.filter(e => e instanceof BbbMeetingCompletedEvent)).toHaveLength(1);

        const second = await completion.complete(ctx, meeting.id, { endedAt: new Date(Date.now() + 3_600_000), source: 'RECONCILIATION' });
        expect(second).toMatchObject({ completed: false, billedSeconds: 0, reason: 'NOT_ACTIVE' });
        expect(await ledgerRows(meeting.id)).toHaveLength(1);
        expect(await usedToday(room.channelId)).toBe(used);
        expect((await meetingOf(meeting.id)).endedAt).toEqual(done.endedAt);
        expect(published.filter(e => e instanceof BbbMeetingCompletedEvent)).toHaveLength(1);
    });

    it('eight completions at once complete the meeting exactly once', async () => {
        const { room, meeting } = await activeMeeting(300);
        const results = await Promise.all(
            Array.from({ length: 8 }, (_, i) => completion.complete(ctx, meeting.id, { endedAt: new Date(), source: i % 2 ? 'WEBHOOK' : 'RECONCILIATION' })),
        );
        expect(results.filter(r => r.completed)).toHaveLength(1);
        expect(await ledgerRows(meeting.id)).toHaveLength(1);
        expect((await roomOf(room.id)).state).toBe('IDLE');
        expect(published.filter(e => e instanceof BbbMeetingCompletedEvent)).toHaveLength(1);
    });

    it('never bills more than the reservation, even for a very late end', async () => {
        const { room, meeting } = await activeMeeting(3 * 3600);
        const result = await completion.complete(ctx, meeting.id, { endedAt: new Date(), source: 'RECONCILIATION' });
        expect(result.billedSeconds).toBe(2700);
        expect(await usedToday(room.channelId)).toBe(2700);
    });

    it('an end time before the start bills nothing', async () => {
        const { room, meeting } = await activeMeeting(60);
        const result = await completion.complete(ctx, meeting.id, { endedAt: new Date(Date.now() - 3_600_000), source: 'WEBHOOK' });
        expect(result.billedSeconds).toBe(0);
        expect(await usedToday(room.channelId)).toBe(0);
    });

    it('leaves meetings that never ran alone, and the room can start a new meeting once it is completed', async () => {
        const room = await freeRooms.ensureFreeRoom({} as never, ++channelSeq as never);
        const { meeting: pending } = await reserveSvc.reserve(ctx, room.id);
        expect(await completion.complete(ctx, pending.id, { endedAt: new Date(), source: 'WEBHOOK' })).toMatchObject({ completed: false, reason: 'NOT_ACTIVE' });
        expect((await meetingOf(pending.id)).state).toBe('PENDING');
        expect(await completion.complete(ctx, 999_999 as never, { endedAt: new Date(), source: 'WEBHOOK' })).toMatchObject({ completed: false, reason: 'NOT_FOUND' });

        await provisioner.provision(pending.id);
        await completion.complete(ctx, pending.id, { endedAt: new Date(), source: 'WEBHOOK' });
        const next = await reserveSvc.reserve(ctx, room.id);
        expect(next.created).toBe(true);
        expect(next.meeting.id).not.toBe(pending.id);
    });

    // ---- the end callback -------------------------------------------------------------------------------

    it('asks BBB for the end callback with a per-meeting token the server can verify', async () => {
        const { meeting } = await activeMeeting();
        const create = fake.callsTo('create').pop()!;
        const url = new URL(create.params.meetingEndedURL);
        expect(`${url.origin}${url.pathname}`).toBe(`${CALLBACK_BASE}/webhooks/bbb/meeting-ended`);
        expect(url.searchParams.get('token')).toBe(bbbCallbackToken(SECRET, meeting.bbbMeetingId));
        expect(url.searchParams.get('token')).not.toBe(bbbCallbackToken(SECRET, 'another-meeting'));
    });

    it('a verified callback is saved, then completes the meeting; a repeat changes nothing', async () => {
        const { room, meeting } = await activeMeeting(400);
        const token = bbbCallbackToken(SECRET, meeting.bbbMeetingId);
        await callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token });
        expect((await meetingOf(meeting.id)).state).toBe('COMPLETED');
        expect(await inboxRows()).toEqual([{ bbbMeetingId: meeting.bbbMeetingId, status: 'PROCESSED', attempts: 1 }]);
        const used = await usedToday(room.channelId);
        expect(used).toBeGreaterThanOrEqual(400);
        expect(used).toBeLessThan(405);

        await callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token });
        expect(await inboxRows()).toHaveLength(1);
        expect(await ledgerRows(meeting.id)).toHaveLength(1);
        expect(await usedToday(room.channelId)).toBe(used);
    });

    it('bills a callback to the process clock even when the database time zone differs', async () => {
        const { meeting } = await activeMeeting(300);
        const before = Date.now();
        await callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token: bbbCallbackToken(SECRET, meeting.bbbMeetingId) });
        const [row] = await db.query(`select "createdAt" from bbb_webhook_inbox where "bbbMeetingId" = $1`, [meeting.bbbMeetingId]);
        expect(Math.abs(new Date(row.createdAt).getTime() - before)).toBeLessThan(5_000);
        const done = await meetingOf(meeting.id);
        expect(done.state).toBe('COMPLETED');
        const [ledger] = await ledgerRows(meeting.id);
        expect(ledger.seconds).toBeGreaterThanOrEqual(300);
        expect(ledger.seconds).toBeLessThan(306);
    });

    it('a bad token is refused with 401, saves nothing and leaves usage as it was', async () => {
        const { room, meeting } = await activeMeeting();
        const before = await usedToday(room.channelId);
        const bad: unknown[] = [undefined, '', 'x', 'g'.repeat(64), bbbCallbackToken('wrong-secret', meeting.bbbMeetingId), bbbCallbackToken(SECRET, 'another-meeting'), 12345];
        for (const token of bad) {
            await expect(callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token })).rejects.toMatchObject({ status: 401 });
        }
        // An unknown meeting or a malformed id looks the same to the caller.
        for (const meetingId of ['no-such-meeting', '', undefined, 'a/../b', 'x'.repeat(101)]) {
            await expect(callbacks.ingest(ctx, { meetingId, token: bbbCallbackToken(SECRET, 'no-such-meeting') })).rejects.toMatchObject({ status: 401 });
        }
        expect(await inboxRows()).toEqual([]);
        expect((await meetingOf(meeting.id)).state).toBe('ACTIVE');
        expect(await ledgerRows(meeting.id)).toEqual([]);
        expect(await usedToday(room.channelId)).toBe(before);
    });

    it('a callback that cannot be processed stays saved and the scheduled retry finishes it', async () => {
        const { meeting } = await activeMeeting(200);
        failNextCompletion = true;
        await callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token: bbbCallbackToken(SECRET, meeting.bbbMeetingId) }); // still answers success
        expect(await inboxRows()).toEqual([{ bbbMeetingId: meeting.bbbMeetingId, status: 'RECEIVED', attempts: 1 }]);
        expect((await meetingOf(meeting.id)).state).toBe('ACTIVE');

        expect((await callbacks.retryPending(ctx, new Date())).retried).toBe(0); // too fresh for the retry
        const later = new Date(Date.now() + 120_000);
        expect((await callbacks.retryPending(ctx, later)).retried).toBe(1);
        expect((await meetingOf(meeting.id)).state).toBe('COMPLETED');
        expect(await inboxRows()).toEqual([{ bbbMeetingId: meeting.bbbMeetingId, status: 'PROCESSED', attempts: 2 }]);
    });

    it('a callback for a meeting BBB has not confirmed yet waits and is processed after activation', async () => {
        const room = await freeRooms.ensureFreeRoom({} as never, ++channelSeq as never);
        const { meeting } = await reserveSvc.reserve(ctx, room.id);
        await callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token: bbbCallbackToken(SECRET, meeting.bbbMeetingId) });
        expect(await inboxRows()).toEqual([{ bbbMeetingId: meeting.bbbMeetingId, status: 'RECEIVED', attempts: 1 }]);
        expect((await meetingOf(meeting.id)).state).toBe('PENDING');
        await provisioner.provision(meeting.id);
        await callbacks.retryPending(ctx, new Date(Date.now() + 120_000));
        expect((await meetingOf(meeting.id)).state).toBe('COMPLETED');
    });

    // ---- evidence log lines (DEC-096) --------------------------------------------------------------------

    describe('log lines that record how a meeting was closed', () => {
        let infoLines: string[];
        beforeEach(() => {
            infoLines = [];
            vi.spyOn(Logger, 'info').mockImplementation((message: string) => {
                infoLines.push(message);
            });
        });
        afterEach(() => {
            vi.restoreAllMocks();
        });

        it('a verified callback is logged with the internal meeting id and the completion with its time basis', async () => {
            const { meeting } = await activeMeeting(400);
            const token = bbbCallbackToken(SECRET, meeting.bbbMeetingId);
            await callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token });

            const received = infoLines.filter(line => line.includes('end callback'));
            expect(received).toEqual([`A BBB end callback for meeting ${String(meeting.id)} was verified.`]);
            const completed = infoLines.filter(line => line.includes('completed by'));
            expect(completed).toHaveLength(1);
            expect(completed[0]).toMatch(
                new RegExp(`^BBB meeting ${String(meeting.id)} completed by WEBHOOK \\(end time basis: CALLBACK_RECEIVED_AT\\): started \\S+, ended \\S+, reserved \\d+s, billed \\d+s\\.$`),
            );
            // never the token, the secret or BBB's meeting id
            for (const line of infoLines) {
                expect(line).not.toContain(token);
                expect(line).not.toContain(SECRET);
                expect(line).not.toContain(meeting.bbbMeetingId);
            }
        });

        it('a repeat callback is logged but completes nothing a second time', async () => {
            const { meeting } = await activeMeeting(400);
            const token = bbbCallbackToken(SECRET, meeting.bbbMeetingId);
            await callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token });
            await callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token });
            expect(infoLines.filter(line => line.includes('end callback'))).toHaveLength(2);
            expect(infoLines.filter(line => line.includes('completed by'))).toHaveLength(1);
        });

        it('a refused callback logs no completion and no verified-callback line', async () => {
            const { meeting } = await activeMeeting(400);
            await expect(callbacks.ingest(ctx, { meetingId: meeting.bbbMeetingId, token: 'wrong' })).rejects.toMatchObject({ status: 401 });
            expect(infoLines).toEqual([]);
        });

        it('a meeting BBB reports as ended is logged with BBB_END_TIME', async () => {
            const { meeting } = await activeMeeting(900);
            fake.markEnded(meeting.bbbMeetingId, Date.now() - 300_000);
            await reconciler.run(ctx);
            const line = infoLines.find(l => l.includes(`BBB meeting ${String(meeting.id)} completed`));
            expect(line).toContain('completed by RECONCILIATION (end time basis: BBB_END_TIME)');
        });

        it('a meeting BBB no longer knows (notFound) is logged with the basis that was really used', async () => {
            const { meeting } = await activeMeeting(900);
            fake.forget(meeting.bbbMeetingId);
            await reconciler.run(ctx);
            const line = infoLines.find(l => l.includes(`BBB meeting ${String(meeting.id)} completed`));
            // notFound carries no end time: the scheduled end (not yet passed here) is unavailable, so the check time is used
            expect(line).toContain('completed by RECONCILIATION (end time basis: RECONCILIATION_TIME)');
        });
    });

    // ---- reconciliation ---------------------------------------------------------------------------------

    it('leaves a running meeting, and a meeting younger than the grace period, alone', async () => {
        const running = await activeMeeting(600);
        const fresh = await activeMeeting(20);
        const summary = await reconciler.run(ctx);
        expect(summary.stillRunning).toBeGreaterThanOrEqual(1);
        expect((await meetingOf(running.meeting.id)).state).toBe('ACTIVE');
        expect((await meetingOf(fresh.meeting.id)).state).toBe('ACTIVE');
        expect(fake.callsTo('getMeetingInfo').filter(c => c.params.meetingID === fresh.meeting.bbbMeetingId)).toHaveLength(0);
        expect(await ledgerRows(running.meeting.id)).toEqual([]);
    });

    it('completes a meeting BBB reports as ended, billed to BBB end time', async () => {
        const { room, meeting } = await activeMeeting(900);
        fake.markEnded(meeting.bbbMeetingId, Date.now() - 300_000); // ended five minutes ago
        const summary = await reconciler.run(ctx);
        expect(summary.completed).toBeGreaterThanOrEqual(1);
        expect((await meetingOf(meeting.id)).state).toBe('COMPLETED');
        const [{ seconds }] = await ledgerRows(meeting.id);
        expect(seconds).toBeGreaterThanOrEqual(598);
        expect(seconds).toBeLessThanOrEqual(602);
        expect((await roomOf(room.id)).state).toBe('IDLE');
    });

    it('completes a meeting BBB no longer knows', async () => {
        const { meeting } = await activeMeeting(300);
        fake.forget(meeting.bbbMeetingId);
        await reconciler.run(ctx);
        expect((await meetingOf(meeting.id)).state).toBe('COMPLETED');
        expect(await ledgerRows(meeting.id)).toHaveLength(1);
    });

    it('during a BBB outage or an unusable answer it closes nothing and usage stays at the reservation', async () => {
        const { room, meeting } = await activeMeeting(600);
        for (const mode of ['down', 'garbage', 'redirect'] as const) {
            fake.mode = mode;
            const summary = await reconciler.run(ctx);
            expect(summary.skipped).toBeGreaterThanOrEqual(1);
            expect(summary.completed).toBe(0);
            expect((await meetingOf(meeting.id)).state).toBe('ACTIVE');
            expect(await ledgerRows(meeting.id)).toEqual([]);
            expect(await usedToday(room.channelId)).toBe(2700);
        }
        fake.mode = 'ok';
        fake.forget(meeting.bbbMeetingId);
        await reconciler.run(ctx);
        expect((await meetingOf(meeting.id)).state).toBe('COMPLETED'); // BBB is back and confirms
    });

    it('a checksum refusal from BBB is skipped, not treated as an end', async () => {
        const { meeting } = await activeMeeting(600);
        const wrong = new FakeBbbServer('some-other-secret', 'sha256');
        await wrong.start();
        try {
            await db.query(`UPDATE bbb_server SET "apiUrl" = $1 WHERE enabled = true`, [wrong.apiUrl]);
            const summary = await reconciler.run(ctx);
            expect(summary.skipped).toBeGreaterThanOrEqual(1);
            expect((await meetingOf(meeting.id)).state).toBe('ACTIVE');
        } finally {
            await wrong.stop();
            await db.query(`UPDATE bbb_server SET "apiUrl" = $1 WHERE enabled = true`, [fake.apiUrl]);
        }
    });

    it('asks BBB to end a meeting that is still running well past its scheduled end, then confirms next run', async () => {
        const { meeting } = await activeMeeting(4000);
        await db.query(`UPDATE bbb_meeting SET "scheduledEndAt" = $2 WHERE id = $1`, [meeting.id, new Date(Date.now() - 6 * 60_000)]);
        expect((await reconciler.run(ctx)).endRequested).toBeGreaterThanOrEqual(1);
        expect(fake.callsTo('end').map(c => c.params.meetingID)).toContain(meeting.bbbMeetingId);
        expect((await meetingOf(meeting.id)).state).toBe('ACTIVE'); // not closed on our own word
        fake.markEnded(meeting.bbbMeetingId, Date.now());
        await reconciler.run(ctx);
        const done = await meetingOf(meeting.id);
        expect(done.state).toBe('COMPLETED');
        expect((await ledgerRows(meeting.id))[0].seconds).toBe(2700); // capped at the reservation
    });

    it('does not ask BBB to end a meeting that is only a little past its scheduled end', async () => {
        const { meeting } = await activeMeeting(3000);
        await db.query(`UPDATE bbb_meeting SET "scheduledEndAt" = $2 WHERE id = $1`, [meeting.id, new Date(Date.now() - 60_000)]);
        await reconciler.run(ctx);
        expect(fake.callsTo('end').filter(c => c.params.meetingID === meeting.bbbMeetingId)).toHaveLength(0);
    });
});
