import { randomBytes } from 'crypto';
import { readdirSync } from 'fs';
import { join } from 'path';

import { AutoIncrementIdStrategy } from '@vendure/core';
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DataSource, MigrationInterface, QueryRunner } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { cancelIfQueued, claimIfQueued } from '../dispatch-request.repository';
import { DispatchRequest } from '../entities/dispatch-request.entity';

/**
 * PR C2a, the merge condition for the cancel-versus-send design: a person's cancellation and a worker's claim of the
 * same request are two conditional updates, and PostgreSQL lets exactly one of them change the row. This drives the
 * REAL repository functions from two REAL connections (two query runners, each in its own transaction) and proves the
 * second one waits for the first one's transaction and then loses, both ways round, on rollback, and over many
 * unordered races. Throwaway database, built by the repository's own migration chain.
 *
 * Set `DISPATCH_TEST_PG_ADMIN_URL` (a role that can create databases). Without it this file is SKIPPED, and a skip is
 * not a pass.
 */
const adminUrl = process.env.DISPATCH_TEST_PG_ADMIN_URL;
const suffix = randomBytes(4).toString('hex');
const MIGRATIONS_DIR = join(__dirname, '../../../migrations');

let admin: DataSource;
let db: DataSource;
let dbName: string;
let seq = 0;

async function loadMigrations(): Promise<(new () => MigrationInterface)[]> {
    const files = readdirSync(MIGRATIONS_DIR).filter(f => /^\d+-.*\.ts$/.test(f)).sort();
    const classes: (new () => MigrationInterface)[] = [];
    for (const file of files) {
        const mod = await import(/* @vite-ignore */ join(MIGRATIONS_DIR, file));
        classes.push(...(Object.values(mod).filter(v => typeof v === 'function') as (new () => MigrationInterface)[]));
    }
    return classes;
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const PENDING = Symbol('pending');
/** Resolves to the promise's value, or to `PENDING` if it is still waiting after `ms`. */
const settleWithin = <T>(p: Promise<T>, ms: number) => Promise.race([p, sleep(ms).then(() => PENDING as typeof PENDING)]);

async function newRequest(opts: { fulfillmentId?: number; attempt?: number; state?: 'QUEUED' | 'CANCELLED' | 'FAILED' } = {}): Promise<{ fulfillmentId: number; dispatchRequestId: string }> {
    const n = ++seq;
    const dispatchRequestId = `dr_race_${suffix}_${n}`;
    const fulfillmentId = opts.fulfillmentId ?? 1000 + n;
    await db.getRepository(DispatchRequest).save(
        new DispatchRequest({
            dispatchRequestId,
            fulfillmentId,
            attempt: opts.attempt ?? 1,
            channelId: 1,
            orderId: 1,
            provider: 'local-hub',
            state: opts.state ?? 'QUEUED',
            zoneCode: 'z',
            maxDistanceKm: 7,
            distanceMetres: 1000,
            acceptanceWindowMinutes: 10,
            maxDeliveryAttempts: 2,
            pincodeAllowlist: ['110001'],
        }),
    );
    return { fulfillmentId, dispatchRequestId };
}

const rowOf = async (dispatchRequestId: string) => (await db.getRepository(DispatchRequest).findOneByOrFail({ dispatchRequestId }));

async function inTransaction(): Promise<QueryRunner> {
    const qr = db.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    return qr;
}

describe.skipIf(!adminUrl)('cancel versus send on PostgreSQL (PR C2a merge condition)', () => {
    beforeAll(async () => {
        setEntityIdStrategy(new AutoIncrementIdStrategy(), [DispatchRequest] as never);
        admin = await new DataSource({ type: 'postgres', url: adminUrl }).initialize();
        dbName = `dispatch_it_race_${suffix}`;
        await admin.query(`CREATE DATABASE "${dbName}"`);
        const url = new URL(adminUrl as string);
        url.pathname = `/${dbName}`;
        db = await new DataSource({
            type: 'postgres',
            url: url.toString(),
            migrations: await loadMigrations(),
            entities: [DispatchRequest],
            extra: { max: 20 },
        }).initialize();
        await db.runMigrations({ transaction: 'each' });
    }, 240_000);

    afterAll(async () => {
        if (db?.isInitialized) await db.destroy();
        if (admin?.isInitialized) {
            await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
            await admin.destroy();
        }
    });

    it('cancel first: the claim waits for the cancelling transaction, then finds nothing to claim', async () => {
        const r = await newRequest();
        const cancelTx = await inTransaction();
        const claimTx = await inTransaction();
        try {
            expect(await cancelIfQueued(cancelTx.manager, r.fulfillmentId, 1)).toBe('CANCELLED'); // row locked, not yet committed
            const claim = claimIfQueued(claimTx.manager, r.dispatchRequestId, new Date(Date.now() + 60_000));
            expect(await settleWithin(claim, 400), 'the claim must be waiting on the row lock').toBe(PENDING);
            await cancelTx.commitTransaction();
            expect(await claim).toBe(false);
            await claimTx.commitTransaction();
        } finally {
            await cancelTx.release();
            await claimTx.release();
        }
        const row = await rowOf(r.dispatchRequestId);
        expect(row.state).toBe('CANCELLED');
        expect(row.sendAttempts).toBe(0);
        expect(row.lockedUntil).toBeNull();
    });

    it('claim first: the cancellation waits for the claiming transaction, then is refused as already sending', async () => {
        const r = await newRequest();
        const claimTx = await inTransaction();
        const cancelTx = await inTransaction();
        try {
            expect(await claimIfQueued(claimTx.manager, r.dispatchRequestId, new Date(Date.now() + 60_000))).toBe(true);
            const cancel = cancelIfQueued(cancelTx.manager, r.fulfillmentId, 1);
            expect(await settleWithin(cancel, 400), 'the cancellation must be waiting on the row lock').toBe(PENDING);
            await claimTx.commitTransaction();
            expect(await cancel).toBe('NOT_QUEUED');
            await cancelTx.commitTransaction();
        } finally {
            await claimTx.release();
            await cancelTx.release();
        }
        const row = await rowOf(r.dispatchRequestId);
        expect(row.state).toBe('SENDING');
        expect(row.sendAttempts).toBe(1);
        expect(row.lockedUntil).not.toBeNull();
    });

    it('a cancellation that rolls back changes nothing: the claim then succeeds', async () => {
        const r = await newRequest();
        const cancelTx = await inTransaction();
        const claimTx = await inTransaction();
        try {
            expect(await cancelIfQueued(cancelTx.manager, r.fulfillmentId, 1)).toBe('CANCELLED');
            const claim = claimIfQueued(claimTx.manager, r.dispatchRequestId, new Date(Date.now() + 60_000));
            expect(await settleWithin(claim, 300)).toBe(PENDING);
            await cancelTx.rollbackTransaction();
            expect(await claim).toBe(true);
            await claimTx.commitTransaction();
        } finally {
            await cancelTx.release();
            await claimTx.release();
        }
        expect((await rowOf(r.dispatchRequestId)).state).toBe('SENDING');
    });

    it('a second claim of the same request loses, and a request that was cancelled or is sending cannot be cancelled again', async () => {
        const r = await newRequest();
        const lease = new Date(Date.now() + 60_000);
        expect(await claimIfQueued(db.manager, r.dispatchRequestId, lease)).toBe(true);
        expect(await claimIfQueued(db.manager, r.dispatchRequestId, lease)).toBe(false);
        expect((await rowOf(r.dispatchRequestId)).sendAttempts).toBe(1);
        expect(await cancelIfQueued(db.manager, r.fulfillmentId, 1)).toBe('NOT_QUEUED');
        const c = await newRequest();
        expect(await cancelIfQueued(db.manager, c.fulfillmentId, 1)).toBe('CANCELLED');
        expect(await cancelIfQueued(db.manager, c.fulfillmentId, 1)).toBe('NOT_QUEUED');
    });

    it('a cancellation names its attempt: an earlier finished attempt is never cancelled or counted in place of the live one', async () => {
        const first = await newRequest({ attempt: 1, state: 'FAILED' });
        const second = await newRequest({ fulfillmentId: first.fulfillmentId, attempt: 2 });
        // Attempt 1 is not queued; the queued attempt 2 must be untouched by a cancel aimed at attempt 1.
        expect(await cancelIfQueued(db.manager, first.fulfillmentId, 1)).toBe('NOT_QUEUED');
        expect((await rowOf(second.dispatchRequestId)).state).toBe('QUEUED');
        // Aimed at attempt 2 it cancels exactly that row, and leaves attempt 1 as it was.
        expect(await cancelIfQueued(db.manager, first.fulfillmentId, 2)).toBe('CANCELLED');
        expect((await rowOf(first.dispatchRequestId)).state).toBe('FAILED');
        // An attempt that does not exist is MISSING even though the Fulfillment has other attempts.
        expect(await cancelIfQueued(db.manager, first.fulfillmentId, 3)).toBe('MISSING');
    });

    it('a Fulfillment with no request row reports MISSING, so the caller can fail closed', async () => {
        expect(await cancelIfQueued(db.manager, 987_654_321, 1)).toBe('MISSING');
    });

    it('60 unordered races: exactly one side wins each time, and the row always agrees with the winner', async () => {
        let cancelWins = 0;
        let claimWins = 0;
        for (let i = 0; i < 60; i++) {
            const r = await newRequest();
            const run = async (side: 'cancel' | 'claim') => {
                const qr = await inTransaction();
                try {
                    await sleep(Math.floor(Math.random() * 8));
                    const won = side === 'cancel' ? (await cancelIfQueued(qr.manager, r.fulfillmentId, 1)) === 'CANCELLED' : await claimIfQueued(qr.manager, r.dispatchRequestId, new Date(Date.now() + 60_000));
                    await sleep(Math.floor(Math.random() * 8)); // hold the lock a moment before committing
                    await qr.commitTransaction();
                    return won;
                } catch (e) {
                    await qr.rollbackTransaction();
                    throw e;
                } finally {
                    await qr.release();
                }
            };
            const [cancelled, claimed] = await Promise.all([run('cancel'), run('claim')]);
            expect(cancelled !== claimed, `race ${i}: cancelled=${cancelled} claimed=${claimed}`).toBe(true);
            const row = await rowOf(r.dispatchRequestId);
            if (cancelled) {
                cancelWins++;
                expect(row.state).toBe('CANCELLED');
                expect(row.sendAttempts).toBe(0);
            } else {
                claimWins++;
                expect(row.state).toBe('SENDING');
                expect(row.sendAttempts).toBe(1);
            }
        }
        // The jitter makes both outcomes occur; if one side never won, the test is not exercising the race.
        expect(cancelWins + claimWins).toBe(60);
        expect(cancelWins, 'cancel never won').toBeGreaterThan(0);
        expect(claimWins, 'claim never won').toBeGreaterThan(0);
    }, 120_000);
});
