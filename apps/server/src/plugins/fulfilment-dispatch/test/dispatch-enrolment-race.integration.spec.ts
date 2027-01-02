import { randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { AutoIncrementIdStrategy, RequestContext, TransactionalConnection } from '@vendure/core';
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DataSource, EntityTarget, MigrationInterface, ObjectLiteral } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DispatchAuditEntry } from '../entities/dispatch-audit-entry.entity';
import { DispatchSellerEnrolment } from '../entities/dispatch-seller-enrolment.entity';
import { DispatchEnrolmentService } from '../dispatch-enrolment.service';

/**
 * First-write race on `DispatchEnrolmentService` (PostgreSQL). Before the fix, two first-time changes for one Channel
 * could both see "no row" and one failed on `UQ_dispatch_seller_enrolment_channel`.
 *
 * Set `DISPATCH_TEST_PG_ADMIN_URL` (a role that can create databases on a disposable local PostgreSQL). Without it
 * this file is SKIPPED, and a skip is not a pass. The table is created by the repository's own migration chain.
 */
const adminUrl = process.env.DISPATCH_TEST_PG_ADMIN_URL;
const suffix = randomBytes(4).toString('hex');
const DB_NAME = `dispatch_it_enrol_${suffix}`;
const MIGRATIONS_DIR = join(__dirname, '../../../migrations');

let admin: DataSource;
let db: DataSource;

async function loadMigrations(): Promise<(new () => MigrationInterface)[]> {
    const files = readdirSync(MIGRATIONS_DIR).filter(f => /^\d+-.*\.ts$/.test(f)).sort();
    const classes: (new () => MigrationInterface)[] = [];
    for (const file of files) {
        const mod = await import(/* @vite-ignore */ join(MIGRATIONS_DIR, file));
        classes.push(...(Object.values(mod).filter(v => typeof v === 'function') as (new () => MigrationInterface)[]));
    }
    return classes;
}

/** A connection double that runs the callback on a real transaction and hands the repositories out of it. */
function connectionFor(source: DataSource): TransactionalConnection {
    return {
        withTransaction: async (_ctx: unknown, work: (ctx: unknown) => Promise<unknown>) =>
            source.transaction(async manager => work({ manager })),
        getRepository: (ctx: { manager?: { getRepository: (e: EntityTarget<ObjectLiteral>) => unknown } } | undefined, entity: EntityTarget<ObjectLiteral>) =>
            (ctx?.manager ?? source.manager).getRepository(entity),
    } as unknown as TransactionalConnection;
}

describe.skipIf(!adminUrl)('DispatchEnrolmentService first-write race (PostgreSQL)', () => {
    beforeAll(async () => {
        setEntityIdStrategy(new AutoIncrementIdStrategy(), [DispatchSellerEnrolment, DispatchAuditEntry]);
        admin = await new DataSource({ type: 'postgres', url: adminUrl as string }).initialize();
        await admin.query(`CREATE DATABASE "${DB_NAME}"`);
        const url = new URL(adminUrl as string);
        url.pathname = `/${DB_NAME}`;
        db = await new DataSource({
            type: 'postgres',
            url: url.toString(),
            migrations: await loadMigrations(),
            entities: [DispatchSellerEnrolment, DispatchAuditEntry],
        }).initialize();
        await db.runMigrations();
    }, 120_000);

    afterAll(async () => {
        await db?.destroy();
        if (admin) {
            await admin.query(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
            await admin.destroy();
        }
    });

    const service = () => new DispatchEnrolmentService(connectionFor(db));
    const ctx = { activeUserId: 7 } as unknown as RequestContext;
    const rows = (channelId: number) => db.getRepository(DispatchSellerEnrolment).find({ where: { channelId } });
    const audits = (channelId: number) => db.getRepository(DispatchAuditEntry).find({ where: { channelId }, order: { id: 'ASC' } });

    it('creates one row and one audit entry when many first-time opt-ins run at once', async () => {
        const channelId = 910001;
        const results = await Promise.allSettled(Array.from({ length: 12 }, () => service().optIn(ctx, channelId)));
        expect(results.filter(r => r.status === 'rejected')).toEqual([]);
        expect(await rows(channelId)).toHaveLength(1);
        const log = await audits(channelId);
        expect(log).toHaveLength(1);
        expect(log[0]).toMatchObject({ subject: 'ENROLMENT', action: 'OPTED_IN', previousValue: 'NONE', newValue: 'OPTED_IN' });
    });

    it('keeps both timestamps when opt-in and a later approve race on an empty Channel', async () => {
        const channelId = 910002;
        await service().optIn(ctx, channelId);
        const results = await Promise.allSettled([
            service().approve(ctx, channelId),
            service().approve(ctx, channelId),
            service().optIn(ctx, channelId),
        ]);
        expect(results.filter(r => r.status === 'rejected')).toEqual([]);
        const [row] = await rows(channelId);
        expect(row.optedInAt).toBeTruthy();
        expect(row.approvedAt).toBeTruthy();
        expect((await audits(channelId)).map(a => a.action)).toEqual(['OPTED_IN', 'APPROVED']);
    });

    it('a racing suspend and opt-in on an empty Channel both land, each audited once', async () => {
        const channelId = 910003;
        const results = await Promise.allSettled([service().suspend(ctx, channelId), service().optIn(ctx, channelId)]);
        expect(results.filter(r => r.status === 'rejected')).toEqual([]);
        const [row] = await rows(channelId);
        expect(row.suspendedAt).toBeTruthy();
        expect(row.optedInAt).toBeTruthy();
        expect((await audits(channelId)).map(a => a.action).sort()).toEqual(['OPTED_IN', 'SUSPENDED']);
    });

    it('refuses approve before opt-in and leaves no row behind', async () => {
        const channelId = 910004;
        await expect(service().approve(ctx, channelId)).rejects.toThrow(/has not opted in/);
        expect(await rows(channelId)).toHaveLength(0);
        expect(await audits(channelId)).toHaveLength(0);
    });

    it('reinstate on a Channel with no row creates nothing', async () => {
        const channelId = 910005;
        await service().reinstate(ctx, channelId);
        expect(await rows(channelId)).toHaveLength(0);
        expect(await audits(channelId)).toHaveLength(0);
    });
});
