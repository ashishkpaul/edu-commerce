import { randomBytes } from 'crypto';
import { readdirSync } from 'fs';
import { join } from 'path';

import { AutoIncrementIdStrategy } from '@vendure/core';
// The entity id columns are added by this internal helper at Vendure bootstrap. A standalone DataSource needs it too.
import { setEntityIdStrategy } from '@vendure/core/dist/entity/set-entity-id-strategy';
import { DataSource, MigrationInterface } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DispatchZoneConfig } from '../entities/dispatch-zone-config.entity';

/**
 * PR A check A3, PR B and PR C2a: the generated `dispatch-zone-config`, `dispatch-status` and
 * `dispatch-request-enrolment-audit` migrations, run as part of
 * the project's real migration chain on throwaway PostgreSQL databases, on (1) an empty database and (2) a
 * database that already holds Channel, Seller, Order and Fulfillment rows from the chain before these
 * migrations. It checks that `dispatch_zone_config` exists and `enabled` defaults to `false`, that the nullable
 * `fulfillment."customFieldsDispatchstatus"` column exists and is null for existing Fulfillments, that existing
 * rows are untouched, and that each `down()` removes only what its migration added. No hand-written SQL
 * migration and no schema synchronisation: the chain is the repository's own.
 *
 * Set `DISPATCH_TEST_PG_ADMIN_URL` (a role that can create databases), for example
 * `postgres://vendure:vendure@localhost:5432/postgres`. Without it this file is SKIPPED, and a skip is not a pass.
 */
const adminUrl = process.env.DISPATCH_TEST_PG_ADMIN_URL;
const suffix = randomBytes(4).toString('hex');
const MIGRATIONS_DIR = join(__dirname, '../../../migrations');
const DISPATCH_FILE = /-dispatch-(zone-config|status|request-enrolment-audit)\.ts$/;

let admin: DataSource;
const created: string[] = [];

async function loadMigrations(include: (file: string) => boolean): Promise<(new () => MigrationInterface)[]> {
    const files = readdirSync(MIGRATIONS_DIR).filter(f => /^\d+-.*\.ts$/.test(f) && include(f)).sort();
    const classes: (new () => MigrationInterface)[] = [];
    for (const file of files) {
        const mod = await import(/* @vite-ignore */ join(MIGRATIONS_DIR, file));
        classes.push(...(Object.values(mod).filter(v => typeof v === 'function') as (new () => MigrationInterface)[]));
    }
    return classes;
}

async function connect(dbName: string, include: (file: string) => boolean): Promise<DataSource> {
    const url = new URL(adminUrl as string);
    url.pathname = `/${dbName}`;
    return new DataSource({
        type: 'postgres',
        url: url.toString(),
        migrations: await loadMigrations(include),
        entities: [DispatchZoneConfig],
    }).initialize();
}

async function newDatabase(label: string): Promise<string> {
    const dbName = `dispatch_it_${label}_${suffix}`;
    await admin.query(`CREATE DATABASE "${dbName}"`);
    created.push(dbName);
    return dbName;
}

/** PR B: the persisted `dispatchStatus` custom field is one nullable varchar column with no default. */
async function expectStatusColumn(db: DataSource) {
    const [col] = await db.query(
        `select is_nullable, data_type, character_maximum_length, column_default from information_schema.columns where table_name = 'fulfillment' and column_name = 'customFieldsDispatchstatus'`,
    );
    expect(col).toEqual({ is_nullable: 'YES', data_type: 'character varying', character_maximum_length: 255, column_default: null });
}

const dbError = (e: unknown) => (e as { driverError?: { code?: string } }).driverError?.code;

/** PR C2a: the request, enrolment and audit tables, their defaults and the uniqueness the design relies on. */
async function expectC2aTables(db: DataSource) {
    const cols = async (table: string) =>
        Object.fromEntries(
            (await db.query(`select column_name, is_nullable, column_default from information_schema.columns where table_name = $1`, [table])).map((c: any) => [c.column_name, c]),
        );
    const request = await cols('dispatch_request');
    expect(Object.keys(request)).toEqual(
        expect.arrayContaining(['dispatchRequestId', 'fulfillmentId', 'attempt', 'channelId', 'orderId', 'provider', 'state', 'sendAttempts', 'lockedUntil', 'providerReference', 'lastErrorCode', 'zoneCode', 'maxDistanceKm', 'distanceMetres', 'acceptanceWindowMinutes', 'maxDeliveryAttempts', 'pincodeAllowlist']),
    );
    // No personal data is stored on a request: no name, phone or address column exists.
    expect(Object.keys(request).filter(c => /name|phone|address(?!.*allow)|street|email/i.test(c) && c !== 'zoneCode')).toEqual([]);
    expect(request.state.column_default).toContain('QUEUED');
    expect(request.attempt.column_default).toContain('1');
    expect(request.sendAttempts.column_default).toBe('0');
    expect(request.lockedUntil.is_nullable).toBe('YES');
    const insert = (id: string, fulfillmentId: number, attempt = 1) =>
        db.query(
            `INSERT INTO dispatch_request ("dispatchRequestId","fulfillmentId","attempt","channelId","orderId","provider","zoneCode","maxDistanceKm","distanceMetres","acceptanceWindowMinutes","maxDeliveryAttempts") VALUES ($1,$2,$3,1,1,'local-hub','z',7,1000,10,2) RETURNING state, "sendAttempts", "pincodeAllowlist"`,
            [id, fulfillmentId, attempt],
        );
    expect((await insert('dr_aaaaaaaa', 1))[0]).toEqual({ state: 'QUEUED', sendAttempts: 0, pincodeAllowlist: [] });
    // One request per idempotency key, and one per Fulfillment attempt.
    await expect(insert('dr_aaaaaaaa', 2)).rejects.toSatisfy((e: unknown) => dbError(e) === '23505');
    await expect(insert('dr_bbbbbbbb', 1)).rejects.toSatisfy((e: unknown) => dbError(e) === '23505');
    await insert('dr_cccccccc', 1, 2);
    await db.query(`DELETE FROM dispatch_request`);
    // Enrolment: one row per Channel, and nothing is opted in or approved by creating one.
    const [enrolment] = await db.query(`INSERT INTO dispatch_seller_enrolment ("channelId") VALUES (1) RETURNING "optedInAt","approvedAt","suspendedAt"`);
    expect(enrolment).toEqual({ optedInAt: null, approvedAt: null, suspendedAt: null });
    await expect(db.query(`INSERT INTO dispatch_seller_enrolment ("channelId") VALUES (1)`)).rejects.toSatisfy((e: unknown) => dbError(e) === '23505');
    await db.query(`DELETE FROM dispatch_seller_enrolment`);
    await db.query(`INSERT INTO dispatch_audit_entry ("channelId","subject","action") VALUES (1,'ENROLMENT','OPTED_IN')`);
    expect(Number((await db.query(`select count(*) from dispatch_audit_entry`))[0].count)).toBe(1);
    await db.query(`DELETE FROM dispatch_audit_entry`);
}

async function expectC2aTablesAbsent(db: DataSource) {
    for (const t of ['dispatch_request', 'dispatch_seller_enrolment', 'dispatch_audit_entry']) {
        expect((await db.query(`select to_regclass('${t}') as t`))[0].t, t).toBeNull();
    }
}

async function expectDispatchTable(db: DataSource) {
    const cols = await db.query(
        `select column_name, is_nullable, column_default from information_schema.columns where table_name = 'dispatch_zone_config' order by column_name`,
    );
    const byName = Object.fromEntries(cols.map((c: any) => [c.column_name, c]));
    expect(Object.keys(byName)).toEqual(
        expect.arrayContaining(['channelId', 'zoneCode', 'provider', 'enabled', 'pincodeAllowlist', 'maxDistanceKm', 'acceptanceWindowMinutes', 'maxDeliveryAttempts', 'maxPinAccuracyM']),
    );
    expect(byName.enabled.is_nullable).toBe('NO');
    expect(byName.enabled.column_default).toBe('false');
    // A zone row inserted without naming `enabled` is off: nothing is switched on by creating a zone.
    const [row] = await db.query(`INSERT INTO dispatch_zone_config ("channelId","zoneCode") VALUES (1,'pilot-a') RETURNING enabled, provider, "pincodeAllowlist", "maxDistanceKm", "acceptanceWindowMinutes", "maxDeliveryAttempts", "maxPinAccuracyM"`);
    expect(row).toEqual({ enabled: false, provider: 'local-hub', pincodeAllowlist: [], maxDistanceKm: 7, acceptanceWindowMinutes: 10, maxDeliveryAttempts: 2, maxPinAccuracyM: null });
    // One zone code per Channel.
    await expect(db.query(`INSERT INTO dispatch_zone_config ("channelId","zoneCode") VALUES (1,'pilot-a')`)).rejects.toSatisfy(
        (e: unknown) => (e as { driverError?: { code?: string } }).driverError?.code === '23505',
    );
    await db.query(`DELETE FROM dispatch_zone_config`);
}

describe.skipIf(!adminUrl)('dispatch_zone_config migration on PostgreSQL', () => {
    beforeAll(async () => {
        setEntityIdStrategy(new AutoIncrementIdStrategy(), [DispatchZoneConfig] as never);
        admin = await new DataSource({ type: 'postgres', url: adminUrl }).initialize();
    }, 60_000);

    afterAll(async () => {
        if (admin?.isInitialized) {
            for (const name of created) await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
            await admin.destroy();
        }
    });

    it('applies on an empty database through the whole chain', async () => {
        const db = await connect(await newDatabase('empty'), () => true);
        try {
            await db.runMigrations({ transaction: 'each' });
            await expectDispatchTable(db);
            await expectStatusColumn(db);
            await expectC2aTables(db);
        } finally {
            await db.destroy();
        }
    }, 180_000);

    it('applies on a populated database and leaves existing Channel, Seller, Order and Fulfillment rows untouched; each down() removes only its own change', async () => {
        const dbName = await newDatabase('populated');
        // 1. Everything the repository had before this migration.
        let db = await connect(dbName, f => !DISPATCH_FILE.test(f));
        try {
            await db.runMigrations({ transaction: 'each' });
            await db.query(`INSERT INTO seller ("name") VALUES ('Existing seller')`);
            await db.query(
                `INSERT INTO channel ("code","token","defaultLanguageCode","defaultCurrencyCode","pricesIncludeTax") VALUES ('existing-channel','existing-token','en','INR',false)`,
            );
            await db.query(
                `INSERT INTO "order" ("code","state","couponCodes","shippingAddress","billingAddress","currencyCode","subTotal","subTotalWithTax") VALUES ('EXISTING-1','PaymentSettled','[]','{}','{}','INR',1000,1000)`,
            );
            await db.query(`INSERT INTO fulfillment ("state","method","handlerCode") VALUES ('Delivered','post','manual-fulfillment')`);
        } finally {
            await db.destroy();
        }
        // 2. The full chain, which runs only the three dispatch migrations.
        db = await connect(dbName, () => true);
        try {
            const before = { seller: 1, channel: 1, order: 1 };
            await db.runMigrations({ transaction: 'each' });
            await expectDispatchTable(db);
            await expectStatusColumn(db);
            await expectC2aTables(db);
            const count = async (t: string) => Number((await db.query(`select count(*) from ${t}`))[0].count);
            expect({ seller: await count('seller'), order: await count('"order"') }).toEqual({ seller: before.seller, order: before.order });
            expect(await count('channel')).toBeGreaterThanOrEqual(before.channel);
            expect((await db.query(`select code, state from "order"`))[0]).toEqual({ code: 'EXISTING-1', state: 'PaymentSettled' });
            // The existing Fulfillment keeps its data and has no dispatch status.
            expect((await db.query(`select state, "handlerCode", "customFieldsDispatchstatus" as status from fulfillment`))[0]).toEqual({
                state: 'Delivered',
                handlerCode: 'manual-fulfillment',
                status: null,
            });
            // down() of the C2a migration drops only its three tables; the status column and zone table stay.
            await db.undoLastMigration({ transaction: 'each' });
            await expectC2aTablesAbsent(db);
            expect((await db.query(`select to_regclass('dispatch_zone_config') as t`))[0].t).toBe('dispatch_zone_config');
            expect((await db.query(`select count(*) from information_schema.columns where table_name = 'fulfillment' and column_name = 'customFieldsDispatchstatus'`))[0].count).toBe('1');
            expect(await count('fulfillment')).toBe(1);
            // down() of the status migration drops only the column; the zone table stays.
            await db.undoLastMigration({ transaction: 'each' });
            expect((await db.query(`select count(*) from information_schema.columns where table_name = 'fulfillment' and column_name = 'customFieldsDispatchstatus'`))[0].count).toBe('0');
            expect((await db.query(`select to_regclass('dispatch_zone_config') as t`))[0].t).toBe('dispatch_zone_config');
            expect(await count('fulfillment')).toBe(1);
            // down() of the zone migration drops only the dispatch table.
            await db.undoLastMigration({ transaction: 'each' });
            expect((await db.query(`select to_regclass('dispatch_zone_config') as t`))[0].t).toBeNull();
            expect(await count('seller')).toBe(1);
            expect(await count('"order"')).toBe(1);
            expect(await count('fulfillment')).toBe(1);
        } finally {
            await db.destroy();
        }
    }, 240_000);
});
