import { randomBytes } from 'crypto';
import { readdirSync } from 'fs';
import { join } from 'path';

import { AutoIncrementIdStrategy, RequestContext } from '@vendure/core';
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DataSource, MigrationInterface } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { istDayKey } from '../allowance/ist-calendar';
import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import { resolveBigBlueButtonOptions } from '../bigbluebutton.options';
import { BbbAllowanceGrant } from '../entities/bbb-allowance-grant.entity';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbServer } from '../entities/bbb-server.entity';
import { BbbUsageAdjustment } from '../entities/bbb-usage-adjustment.entity';
import { BbbUsageKind, BbbUsageLedgerEntry } from '../entities/bbb-usage-ledger-entry.entity';
import { BbbFreeMeetingService } from '../provisioning/bbb-free-meeting.service';
import { BbbFreeRoomService } from '../provisioning/bbb-free-room.service';
import { BbbSecretCipherService } from '../services/bbb-secret-cipher.service';
import { BbbOperationsService, MAX_OPERATIONS_PAGE_SIZE } from '../services/bbb-operations.service';
import { BbbScopeService } from '../services/bbb-scope.service';
import { BbbServerService } from '../services/bbb-server.service';
import { BbbStateService } from '../services/bbb-state.service';

/**
 * The portal read side and the allowance correction on PostgreSQL. Needs `BBB_TEST_PG_ADMIN_URL` (or
 * `REVIEWS_TEST_PG_ADMIN_URL`); skipped without it.
 */
const adminUrl = process.env.BBB_TEST_PG_ADMIN_URL ?? process.env.REVIEWS_TEST_PG_ADMIN_URL;
const dbName = `bbb_ops_it_${randomBytes(4).toString('hex')}`;
const MIGRATIONS_DIR = join(__dirname, '../../../migrations');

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
const connection = {
    getRepository: (ctx: { manager?: DataSource['manager'] } | undefined, entity: never) => (ctx?.manager ?? db.manager).getRepository(entity),
    withTransaction: async (ctx: { manager?: unknown }, work: (c: unknown) => Promise<unknown>) =>
        ctx?.manager ? work(ctx) : db.transaction(manager => work({ manager })),
    rawConnection: undefined,
};
// Channel 1 is the Default Channel in these tests: the platform view. A seller Channel gets its own context.
const ctx = { channelId: 1 } as RequestContext;
const sellerCtx = (channelId: number) => ({ channelId }) as unknown as RequestContext;
const options = resolveBigBlueButtonOptions({ serverSecretEncryptionKey: 'k'.repeat(40), allowInsecureServerUrls: true });
const caps = { dailySeconds: 45 * 60, monthlySeconds: 600 * 60 };

let ops: BbbOperationsService;
let freeRooms: BbbFreeRoomService;
let meetings: BbbFreeMeetingService;
let allowance: BbbAllowanceService;

// Channel names come from Vendure's Channel table, which this small database does not have: a stand-in reader.
const labels = {
    labels: async (_ctx: unknown, ids: unknown[]) =>
        new Map(ids.map(id => [String(id), { code: `seller-${String(id)}`, sellerName: `Academy ${String(id)}` }])),
};

describe.skipIf(!adminUrl)('BBB portal operations on PostgreSQL', () => {
    beforeAll(async () => {
        const entities = [BbbServer, BbbRoom, BbbMeeting, BbbAllowanceGrant, BbbUsageLedgerEntry, BbbUsageAdjustment];
        setEntityIdStrategy(new AutoIncrementIdStrategy(), entities as never);
        admin = await new DataSource({ type: 'postgres', url: adminUrl }).initialize();
        await admin.query(`CREATE DATABASE "${dbName}"`);
        const url = new URL(adminUrl as string);
        url.pathname = `/${dbName}`;
        db = await new DataSource({ type: 'postgres', url: url.toString(), migrations: await loadMigrations(), entities }).initialize();
        await db.runMigrations({ transaction: 'each' });

        const cipher = new BbbSecretCipherService(options);
        const servers = new BbbServerService(connection as never, cipher, options);
        await servers.create(ctx, { name: 'ops', apiUrl: 'http://127.0.0.1:9/bigbluebutton/api', secret: 'x'.repeat(24) });
        allowance = new BbbAllowanceService(connection as never, { capsFor: async () => caps } as never);
        freeRooms = new BbbFreeRoomService(connection as never);
        meetings = new BbbFreeMeetingService(
            connection as never,
            allowance,
            servers,
            new BbbStateService(connection as never),
            { publish: async () => undefined } as never,
            options,
        );
        const scopes = new BbbScopeService({ getDefaultChannel: async () => ({ id: 1 }) } as never);
        ops = new BbbOperationsService(connection as never, allowance, labels as never, scopes);
    }, 120_000);

    afterAll(async () => {
        if (db?.isInitialized) await db.destroy();
        if (admin?.isInitialized) {
            await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
            await admin.destroy();
        }
    });

    it('lists free rooms with their Channel labels, newest change first, and pages them', async () => {
        for (const channel of [2001, 2002, 2003]) await freeRooms.ensureFreeRoom(ctx, channel as never);
        const all = await ops.freeRooms(ctx, { take: 2 });
        expect(all.totalItems).toBeGreaterThanOrEqual(3);
        expect(all.items).toHaveLength(2);
        expect(all.items[0].sellerName).toMatch(/^Academy /);
        expect(all.items[0].channelCode).toMatch(/^seller-/);
        const second = await ops.freeRooms(ctx, { skip: 2, take: 2 });
        expect(second.items.map(i => i.id)).not.toContain(all.items[0].id);
    });

    it('filters rooms by state and by Channel', async () => {
        const room = await freeRooms.ensureFreeRoom(ctx, 2010 as never);
        await db.query(`UPDATE bbb_room SET state = 'FAILED', "lastError" = 'BBB refused', "failureCount" = 2 WHERE id = $1`, [room.id]);
        const failed = await ops.freeRooms(ctx, { state: BbbRoomState.FAILED });
        expect(failed.items.map(i => String(i.channelId))).toContain('2010');
        expect(failed.items.every(i => i.state === BbbRoomState.FAILED)).toBe(true);
        expect(failed.items.find(i => String(i.channelId) === '2010')).toMatchObject({ lastError: 'BBB refused', failureCount: 2 });
        const one = await ops.freeRooms(ctx, { channelId: 2001 as never });
        expect(one.items.map(i => String(i.channelId))).toEqual(['2001']);
    });

    it('never returns more than the page cap, and a bad page falls back to safe values', async () => {
        const big = await ops.freeRooms(ctx, { take: 100_000, skip: -5 });
        expect(big.items.length).toBeLessThanOrEqual(MAX_OPERATIONS_PAGE_SIZE);
        const zero = await ops.meetings(ctx, { take: 0 });
        expect(zero.items.length).toBeLessThanOrEqual(1);
    });

    it('shows a room\'s open meeting with its reservation, and a settled meeting with its real seconds', async () => {
        const room = await freeRooms.ensureFreeRoom(ctx, 2020 as never);
        const { meeting } = await meetings.reserve(ctx, room.id as never);
        const listed = await ops.freeRooms(ctx, { channelId: 2020 as never });
        expect(listed.items[0].openMeeting).toMatchObject({ id: meeting.id, state: BbbMeetingState.PENDING, reservedSeconds: 45 * 60, usedSeconds: null });

        await allowance.appendUsage(ctx, { meetingId: meeting.id, kind: BbbUsageKind.MEETING_SECONDS, seconds: 600, source: 'COMPLETION' });
        await db.query(`UPDATE bbb_meeting SET state = 'COMPLETED' WHERE id = $1`, [meeting.id]);
        const done = await ops.meetings(ctx, { channelId: 2020 as never, state: BbbMeetingState.COMPLETED });
        expect(done.items).toHaveLength(1);
        expect(done.items[0]).toMatchObject({ reservedSeconds: 45 * 60, usedSeconds: 600 });
    });

    it('reports the allowance the reservation itself uses', async () => {
        const status = await ops.allowanceFor(ctx, 2020 as never);
        expect(status.dailyCapSeconds).toBe(45 * 60);
        expect(status.usedTodaySeconds).toBe(600);
        expect(status.allowedSeconds).toBe(45 * 60 - 600);
    });

    it('credits minutes back as its own row, changing no original fact, and the allowance grows', async () => {
        const before = await ops.allowanceFor(ctx, 2020 as never);
        const grantsBefore = await db.getRepository(BbbAllowanceGrant).count();
        const ledgerBefore = await db.getRepository(BbbUsageLedgerEntry).count();
        const row = await ops.adjust(ctx, { channelId: 2020 as never, deltaMinutes: -5, reason: 'BBB dropped everyone at minute 3' }, 77 as never);
        expect(row).toMatchObject({ deltaSeconds: -300, dayKey: istDayKey(new Date()), actorAdministratorId: 77 });
        const after = await ops.allowanceFor(ctx, 2020 as never);
        expect(after.usedTodaySeconds).toBe(before.usedTodaySeconds - 300);
        expect(await db.getRepository(BbbAllowanceGrant).count()).toBe(grantsBefore);
        expect(await db.getRepository(BbbUsageLedgerEntry).count()).toBe(ledgerBefore);
        const history = await ops.adjustments(ctx, 2020 as never);
        expect(history[0]).toMatchObject({ deltaSeconds: -300, reason: 'BBB dropped everyone at minute 3' });
    });

    it('refuses a zero, fractional, oversized or reasonless correction, and a Channel without a free room', async () => {
        const base = { channelId: 2020 as never, deltaMinutes: 5, reason: 'ok' };
        await expect(ops.adjust(ctx, { ...base, deltaMinutes: 0 }, 1 as never)).rejects.toThrow(/whole number of minutes/);
        await expect(ops.adjust(ctx, { ...base, deltaMinutes: 1.5 }, 1 as never)).rejects.toThrow(/whole number of minutes/);
        await expect(ops.adjust(ctx, { ...base, deltaMinutes: 1441 }, 1 as never)).rejects.toThrow(/at most 1440/);
        await expect(ops.adjust(ctx, { ...base, reason: '   ' }, 1 as never)).rejects.toThrow(/reason/);
        await expect(ops.adjust(ctx, { ...base, dayKey: 'yesterday' }, 1 as never)).rejects.toThrow(/YYYY-MM-DD/);
        await expect(ops.adjust(ctx, { ...base, channelId: 999_999 as never }, 1 as never)).rejects.toThrow(/no free room/);
    });

    describe('a seller Channel (DEC-080)', () => {
        it('sees only its own room even when it sends another Channel id', async () => {
            const own = await ops.freeRooms(sellerCtx(2001));
            expect(own.items.map(i => String(i.channelId))).toEqual(['2001']);
            const guessed = await ops.freeRooms(sellerCtx(2001), { channelId: 2002 as never });
            expect(guessed.items.map(i => String(i.channelId))).toEqual(['2001']);
            const guessedByState = await ops.freeRooms(sellerCtx(2001), { state: BbbRoomState.FAILED });
            expect(guessedByState.items).toHaveLength(0);
        });

        it('sees only its own meetings, and another Channel\'s room id matches nothing', async () => {
            const own = await ops.meetings(sellerCtx(2020));
            expect(own.items.length).toBeGreaterThan(0);
            expect(own.items.every(m => String(m.channelId) === '2020')).toBe(true);
            const otherRoom = await db.getRepository(BbbRoom).findOneByOrFail({ channelId: 2001 as never });
            const guessed = await ops.meetings(sellerCtx(2020), { roomId: otherRoom.id as never, channelId: 2001 as never });
            expect(guessed.items).toHaveLength(0);
            expect(guessed.totalItems).toBe(0);
            // The platform still sees them all.
            expect((await ops.meetings(ctx)).totalItems).toBeGreaterThan(own.totalItems - 1);
        });

        it('does not see server ids or error text, which the platform does', async () => {
            const room = await db.getRepository(BbbRoom).findOneByOrFail({ channelId: 2010 as never });
            const platform = await ops.freeRooms(ctx, { channelId: 2010 as never });
            expect(platform.items[0].lastError).toBe('BBB refused');
            const seller = await ops.freeRooms(sellerCtx(2010));
            expect(seller.items[0]).toMatchObject({ id: room.id, state: BbbRoomState.FAILED, lastError: null });
            await db.query(`UPDATE bbb_meeting SET "lastError" = 'create failed', "serverId" = 1 WHERE "channelId" = 2020`);
            const meeting = (await ops.meetings(sellerCtx(2020))).items[0];
            expect(meeting).toMatchObject({ lastError: null, serverId: null });
            const forPlatform = (await ops.meetings(ctx, { channelId: 2020 as never })).items[0];
            expect(forPlatform).toMatchObject({ lastError: 'create failed' });
            expect(forPlatform.serverId).not.toBeNull();
        });

        it('reads its own allowance but not another Channel\'s', async () => {
            await expect(ops.allowanceFor(sellerCtx(2020), 2020 as never)).resolves.toMatchObject({ dailyCapSeconds: 45 * 60 });
            await expect(ops.allowanceFor(sellerCtx(2020), 2001 as never)).rejects.toThrow();
        });

        it('cannot correct an allowance or read the correction history, even for its own Channel', async () => {
            await expect(ops.adjust(sellerCtx(2020), { channelId: 2020 as never, deltaMinutes: -10, reason: 'free minutes please' }, 5 as never)).rejects.toThrow();
            await expect(ops.adjustments(sellerCtx(2020), 2020 as never)).rejects.toThrow();
            const before = await db.getRepository(BbbUsageAdjustment).count();
            expect(before).toBeGreaterThan(0);
        });

        it('reports who is looking: platform or a Channel', async () => {
            expect(await ops.viewScope(ctx)).toEqual({ platform: true, channelId: 1 });
            expect(await ops.viewScope(sellerCtx(2020))).toEqual({ platform: false, channelId: 2020 });
        });
    });

    it('never lets a correction push used time below zero', async () => {
        await ops.adjust(ctx, { channelId: 2001 as never, deltaMinutes: -1000, reason: 'test floor' }, 1 as never);
        const status = await ops.allowanceFor(ctx, 2001 as never);
        expect(status.usedTodaySeconds).toBe(0);
        expect(status.allowedSeconds).toBe(45 * 60);
    });
});
