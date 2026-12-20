import { randomBytes } from 'crypto';
import { readdirSync } from 'fs';
import { join } from 'path';

import { AutoIncrementIdStrategy, RequestContext } from '@vendure/core';
// The entity id columns are added by this internal helper at Vendure bootstrap. A standalone DataSource needs it too.
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DataSource, MigrationInterface } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import { IllegalBbbTransitionError } from '../bbb-state-machines';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbServer } from '../entities/bbb-server.entity';
import { BbbConcurrentModificationError, BbbStateService } from '../services/bbb-state.service';

/**
 * Runs the project's real migration chain on a throwaway PostgreSQL database and checks the guarantees the
 * BBB tables give at database level: one free room per Channel, one open meeting per room, unique meeting
 * ids, and the optimistic `version` of `BbbStateService`. The tables hold no foreign keys, so no Vendure
 * catalogue is needed.
 *
 * Set `BBB_TEST_PG_ADMIN_URL` (a role that can create databases), for example
 * `postgres://vendure:vendure@localhost:5432/postgres`. Without it the file is skipped.
 */
const adminUrl = process.env.BBB_TEST_PG_ADMIN_URL ?? process.env.REVIEWS_TEST_PG_ADMIN_URL;
const dbName = `bbb_it_${randomBytes(4).toString('hex')}`;
const MIGRATIONS_DIR = join(__dirname, '../../../migrations');

let admin: DataSource;
let db: DataSource;
let state: BbbStateService;
const ctx = {} as RequestContext;

async function loadMigrations(): Promise<(new () => MigrationInterface)[]> {
    const files = readdirSync(MIGRATIONS_DIR).filter(f => /^\d+-.*\.ts$/.test(f)).sort();
    const classes: (new () => MigrationInterface)[] = [];
    for (const file of files) {
        const mod = await import(/* @vite-ignore */ join(MIGRATIONS_DIR, file));
        classes.push(...(Object.values(mod).filter(v => typeof v === 'function') as (new () => MigrationInterface)[]));
    }
    return classes;
}

const code = (e: unknown) => (e as { driverError?: { code?: string } }).driverError?.code;
let seq = 0;
const roomSql = `INSERT INTO bbb_room ("channelId","kind","name","roomUid") VALUES ($1,'FREE','Free room',$2) RETURNING id`;
const meetingSql = `INSERT INTO bbb_meeting ("roomId","channelId","bbbMeetingId","state") VALUES ($1,$2,$3,$4) RETURNING id`;
const uid = () => `uid-${++seq}-${randomBytes(3).toString('hex')}`;

describe.skipIf(!adminUrl)('BBB tables on PostgreSQL', () => {
    beforeAll(async () => {
        setEntityIdStrategy(new AutoIncrementIdStrategy(), [BbbServer, BbbRoom, BbbMeeting] as never);
        admin = await new DataSource({ type: 'postgres', url: adminUrl }).initialize();
        await admin.query(`CREATE DATABASE "${dbName}"`);
        const url = new URL(adminUrl as string);
        url.pathname = `/${dbName}`;
        db = await new DataSource({
            type: 'postgres',
            url: url.toString(),
            migrations: await loadMigrations(),
            entities: [BbbServer, BbbRoom, BbbMeeting],
        }).initialize();
        await db.runMigrations({ transaction: 'each' });
        const connection = { getRepository: (_ctx: unknown, entity: never) => db.getRepository(entity) } as never;
        state = new BbbStateService(connection);
    }, 120_000);

    afterAll(async () => {
        if (db?.isInitialized) await db.destroy();
        if (admin?.isInitialized) {
            await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
            await admin.destroy();
        }
    });

    it('adds the optional availability window to the room as two nullable columns, empty for every room', async () => {
        const cols = await db.query(
            `select column_name, is_nullable, data_type from information_schema.columns where table_name = 'bbb_room' and column_name in ('availableFrom', 'availableUntil') order by 1`,
        );
        expect(cols).toEqual([
            { column_name: 'availableFrom', is_nullable: 'YES', data_type: 'timestamp without time zone' },
            { column_name: 'availableUntil', is_nullable: 'YES', data_type: 'timestamp without time zone' },
        ]);
        const [room] = await db.query(`INSERT INTO bbb_room ("channelId","kind","name","roomUid") VALUES (990001,'FREE','Free room','uid-window-null') RETURNING "availableFrom", "availableUntil"`);
        expect(room).toEqual({ availableFrom: null, availableUntil: null });
        await db.query(`DELETE FROM bbb_room WHERE "roomUid" = 'uid-window-null'`);
    });

    it('creates the room, meeting, server, allowance and usage tables and their indexes', async () => {
        const tables = (await db.query(`select table_name from information_schema.tables where table_name like 'bbb_%' order by 1`)).map((r: any) => r.table_name);
        expect(tables).toEqual([
            'bbb_allowance_grant',
            'bbb_meeting',
            'bbb_room',
            'bbb_room_invite',
            'bbb_server',
            'bbb_usage_adjustment',
            'bbb_usage_ledger',
            'bbb_webhook_inbox',
        ]);
        const idx = Object.fromEntries((await db.query(`select indexname, indexdef from pg_indexes where tablename like 'bbb_%'`)).map((r: any) => [r.indexname, r.indexdef as string]));
        expect(idx['IDX_bbb_room_one_free_per_channel']).toMatch(/UNIQUE INDEX .*\("channelId"\) WHERE .*'FREE'/);
        expect(idx['IDX_bbb_meeting_one_open_per_room']).toMatch(/UNIQUE INDEX .*\("roomId"\) WHERE .*PENDING.*PROVISIONING.*ACTIVE/);
        expect(idx['IDX_bbb_meeting_bbb_id']).toMatch(/UNIQUE INDEX .*\("bbbMeetingId"\)/);
        expect(idx['IDX_bbb_room_uid']).toMatch(/UNIQUE INDEX .*\("roomUid"\)/);
        expect(idx['IDX_bbb_allowance_grant_meeting']).toMatch(/UNIQUE INDEX .*\("meetingId"\)/);
        expect(idx['IDX_bbb_usage_ledger_unique']).toMatch(/UNIQUE INDEX .*\("meetingId", "grantId", kind\)/);
        expect(idx['IDX_bbb_room_invite_token']).toMatch(/UNIQUE INDEX .*\("tokenHash"\)/);
        expect(idx['IDX_bbb_webhook_inbox_meeting']).toMatch(/UNIQUE INDEX .*\("bbbMeetingId"\)/);
        expect(idx['IDX_bbb_server_name']).toMatch(/UNIQUE INDEX .*\("?name"?\)/);
    });

    it('allows one free room per Channel, however many Channels there are', async () => {
        await db.query(roomSql, [101, uid()]);
        await expect(db.query(roomSql, [101, uid()])).rejects.toSatisfy((e: unknown) => code(e) === '23505');
        await db.query(roomSql, [102, uid()]);
    });

    it('allows one open meeting per room but any number of finished ones', async () => {
        const [{ id: roomId }] = await db.query(roomSql, [201, uid()]);
        await db.query(meetingSql, [roomId, 201, uid(), 'COMPLETED']);
        await db.query(meetingSql, [roomId, 201, uid(), 'COMPLETED']);
        await db.query(meetingSql, [roomId, 201, uid(), 'FAILED']);
        await db.query(meetingSql, [roomId, 201, uid(), 'ACTIVE']);
        for (const open of ['PENDING', 'PROVISIONING', 'ACTIVE']) {
            await expect(db.query(meetingSql, [roomId, 201, uid(), open])).rejects.toSatisfy((e: unknown) => code(e) === '23505');
        }
    });

    it('two concurrent reservations for one room produce exactly one meeting', async () => {
        const [{ id: roomId }] = await db.query(roomSql, [202, uid()]);
        const results = await Promise.allSettled(
            Array.from({ length: 8 }, () => db.query(meetingSql, [roomId, 202, uid(), 'PENDING'])),
        );
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter(r => r.status === 'rejected')).toHaveLength(7);
    });

    it('rejects a repeated BBB meeting id', async () => {
        const [{ id: a }] = await db.query(roomSql, [301, uid()]);
        const [{ id: b }] = await db.query(roomSql, [302, uid()]);
        const same = uid();
        await db.query(meetingSql, [a, 301, same, 'COMPLETED']);
        await expect(db.query(meetingSql, [b, 302, same, 'PENDING'])).rejects.toSatisfy((e: unknown) => code(e) === '23505');
    });

    it('BbbStateService moves a room, bumps the version and keeps the patch', async () => {
        const [{ id }] = await db.query(roomSql, [401, uid()]);
        const provisioning = await state.transitionRoom(ctx, id, BbbRoomState.PROVISIONING);
        expect(provisioning.state).toBe(BbbRoomState.PROVISIONING);
        expect(provisioning.version).toBe(2);
        const failed = await state.transitionRoom(ctx, id, BbbRoomState.FAILED, {
            expectedVersion: 2,
            patch: { lastError: 'BBB unreachable', failureCount: 1 },
        });
        expect(failed).toMatchObject({ state: 'FAILED', version: 3, lastError: 'BBB unreachable', failureCount: 1 });
    });

    it('rejects an illegal move and leaves the row unchanged', async () => {
        const [{ id }] = await db.query(roomSql, [402, uid()]);
        await expect(state.transitionRoom(ctx, id, BbbRoomState.ACTIVE)).rejects.toBeInstanceOf(IllegalBbbTransitionError);
        const [row] = await db.query(`select state, version from bbb_room where id=$1`, [id]);
        expect(row).toEqual({ state: 'IDLE', version: 1 });
    });

    it('a stale expected version loses: the second writer gets a conflict and changes nothing', async () => {
        const [{ id }] = await db.query(roomSql, [403, uid()]);
        await state.transitionRoom(ctx, id, BbbRoomState.PROVISIONING, { expectedVersion: 1 });
        await expect(state.transitionRoom(ctx, id, BbbRoomState.ACTIVE, { expectedVersion: 1 })).rejects.toBeInstanceOf(
            BbbConcurrentModificationError,
        );
        const [row] = await db.query(`select state, version from bbb_room where id=$1`, [id]);
        expect(row).toEqual({ state: 'PROVISIONING', version: 2 });
    });

    it('of many workers moving the same room at once, exactly one wins', async () => {
        const [{ id }] = await db.query(roomSql, [404, uid()]);
        const results = await Promise.allSettled(
            Array.from({ length: 10 }, () => state.transitionRoom(ctx, id, BbbRoomState.PROVISIONING)),
        );
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        for (const loser of results.filter(r => r.status === 'rejected') as PromiseRejectedResult[]) {
            expect([BbbConcurrentModificationError, IllegalBbbTransitionError].some(C => loser.reason instanceof C)).toBe(true);
        }
        const [row] = await db.query(`select state, version from bbb_room where id=$1`, [id]);
        expect(row).toEqual({ state: 'PROVISIONING', version: 2 });
    });

    it('completes a meeting through the legal path and then refuses to touch it again', async () => {
        const [{ id: roomId }] = await db.query(roomSql, [405, uid()]);
        const [{ id }] = await db.query(meetingSql, [roomId, 405, uid(), 'PENDING']);
        await state.transitionMeeting(ctx, id, BbbMeetingState.PROVISIONING);
        await state.transitionMeeting(ctx, id, BbbMeetingState.ACTIVE, { patch: { internalMeetingId: 'internal-1', startedAt: new Date() } });
        const done = await state.transitionMeeting(ctx, id, BbbMeetingState.COMPLETED, { patch: { endedAt: new Date() } });
        expect(done).toMatchObject({ state: 'COMPLETED', internalMeetingId: 'internal-1', version: 4 });
        await expect(state.transitionMeeting(ctx, id, BbbMeetingState.COMPLETED)).rejects.toBeInstanceOf(IllegalBbbTransitionError);
        await expect(state.transitionMeeting(ctx, id, BbbMeetingState.ACTIVE)).rejects.toBeInstanceOf(IllegalBbbTransitionError);
        // The room is free again once its meeting is done.
        await db.query(meetingSql, [roomId, 405, uid(), 'PENDING']);
    });

    it('rolls back to nothing with down and comes back with up', async () => {
        const names = async () =>
            (await db.query(`select table_name from information_schema.tables where table_name like 'bbb_%' order by 1`)).map((r: any) => r.table_name);
        // Migrations from other parts of the app (such as a Vendure upgrade) can sit on top of the BBB ones, so undo
        // until the table in question is gone, never a fixed number of times. The cap only stops a runaway loop.
        const undoUntilGone = async (table: string) => {
            for (let i = 0; i < 50 && (await names()).includes(table); i++) {
                await db.undoLastMigration({ transaction: 'each' });
            }
        };
        const availabilityColumns = async () =>
            (await db.query(`select column_name from information_schema.columns where table_name = 'bbb_room' and column_name in ('availableFrom', 'availableUntil')`)).length;
        expect(await availabilityColumns()).toBe(2);
        for (let i = 0; i < 50 && (await availabilityColumns()) > 0; i++) {
            await db.undoLastMigration({ transaction: 'each' });
        }
        expect(await availabilityColumns()).toBe(0);
        await undoUntilGone('bbb_webhook_inbox');
        expect(await names()).toHaveLength(7);
        await undoUntilGone('bbb_room_invite');
        expect(await names()).toHaveLength(6);
        await undoUntilGone('bbb_allowance_grant');
        expect(await names()).toEqual(['bbb_meeting', 'bbb_room', 'bbb_server']);
        await undoUntilGone('bbb_server');
        expect(await names()).toEqual([]);
        await db.runMigrations({ transaction: 'each' });
        expect(await names()).toHaveLength(8);
    });
});
