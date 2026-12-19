import { randomBytes } from 'crypto';
import { readdirSync } from 'fs';
import { join } from 'path';

import { DataSource, MigrationInterface } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Runs the project's real migration chain on a throwaway PostgreSQL database and checks what the reviews
 * migration guarantees at the database level: the unique indexes that make "one review per order line"
 * true under concurrency (PLUGIN-ROADMAP R2), and a working `down`.
 *
 * Needs a role that can create databases. Set `REVIEWS_TEST_PG_ADMIN_URL`, for example
 * `postgres://vendure:vendure@localhost:5432/postgres`. Without it the whole file is skipped, so
 * `npm test` still works on a machine without PostgreSQL.
 */
const adminUrl = process.env.REVIEWS_TEST_PG_ADMIN_URL;
const dbName = `reviews_it_${randomBytes(4).toString('hex')}`;
const MIGRATIONS_DIR = join(__dirname, '../../../../migrations');

let admin: DataSource;
let db: DataSource;
let canSkipForeignKeys = false;

async function loadMigrations(): Promise<(new () => MigrationInterface)[]> {
    const files = readdirSync(MIGRATIONS_DIR).filter(f => /^\d+-.*\.ts$/.test(f)).sort();
    const classes: (new () => MigrationInterface)[] = [];
    for (const file of files) {
        const mod = await import(/* @vite-ignore */ join(MIGRATIONS_DIR, file));
        classes.push(...(Object.values(mod).filter(v => typeof v === 'function') as (new () => MigrationInterface)[]));
    }
    return classes;
}

const reviewSql = `INSERT INTO product_review ("channelId","productId","customerId","orderLineId","serviceEnquiryId","evidenceKind","rating","authorDisplayName") VALUES ($1,$2,$3,$4,$5,'VERIFIED_PURCHASE',5,'Asha K.')`;
const code = (e: unknown) => (e as { code?: string; driverError?: { code?: string } }).driverError?.code ?? (e as { code?: string }).code;

describe.skipIf(!adminUrl)('reviews migration on PostgreSQL', () => {
    beforeAll(async () => {
        admin = await new DataSource({ type: 'postgres', url: adminUrl }).initialize();
        await admin.query(`CREATE DATABASE "${dbName}"`);
        const url = new URL(adminUrl as string);
        url.pathname = `/${dbName}`;
        db = await new DataSource({ type: 'postgres', url: url.toString(), migrations: await loadMigrations(), entities: [] }).initialize();
        await db.runMigrations({ transaction: 'each' });

        // Foreign keys would need a full Vendure catalogue to satisfy. Skipping them lets these tests exercise
        // the unique indexes in isolation. It needs a superuser; without one only the structural tests run.
        const [{ rolsuper }] = await db.query(`select rolsuper from pg_roles where rolname = current_user`);
        if (rolsuper) {
            await admin.query(`ALTER DATABASE "${dbName}" SET session_replication_role = replica`);
            await db.destroy();
            db = await new DataSource({ type: 'postgres', url: url.toString(), migrations: await loadMigrations(), entities: [] }).initialize();
            canSkipForeignKeys = true;
        }
    }, 120_000);

    afterAll(async () => {
        if (db?.isInitialized) await db.destroy();
        if (admin?.isInitialized) {
            await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
            await admin.destroy();
        }
    });

    it('creates the review tables with their indexes', async () => {
        const tables = (await db.query(`select table_name from information_schema.tables where table_name like 'product_review%' order by 1`)).map((r: any) => r.table_name);
        expect(tables).toEqual(['product_review', 'product_review_audit', 'product_review_channels_channel', 'product_review_report']);
        const idx = Object.fromEntries((await db.query(`select indexname, indexdef from pg_indexes where tablename like 'product_review%'`)).map((r: any) => [r.indexname, r.indexdef as string]));
        expect(idx['IDX_product_review_order_line']).toMatch(/UNIQUE INDEX .*\("orderLineId"\)/);
        expect(idx['IDX_product_review_service_enquiry']).toMatch(/UNIQUE INDEX .*\("serviceEnquiryId"\)/);
        expect(idx['IDX_product_review_report_unique']).toMatch(/UNIQUE INDEX .*\("reviewId", "reporterCustomerId"\)/);
        expect(idx['IDX_product_review_product_state']).toBeDefined();
        expect(idx['IDX_product_review_channel_state']).toBeDefined();
    });

    it('the report table has no stray reporterId column (a bug the migration diff caught)', async () => {
        const cols = (await db.query(`select column_name from information_schema.columns where table_name='product_review_report'`)).map((r: any) => r.column_name);
        expect(cols).toContain('reporterCustomerId');
        expect(cols).not.toContain('reporterId');
    });

    it('rejects a second review of the same order line or enquiry, but allows many NULLs', async (ctx) => {
        if (!canSkipForeignKeys) return ctx.skip();
        await db.query(reviewSql, [2, 7, 5, 4001, null]);
        await expect(db.query(reviewSql, [2, 7, 6, 4001, null])).rejects.toSatisfy((e: unknown) => code(e) === '23505');
        await db.query(reviewSql, [2, 7, 5, null, 5001]);
        await db.query(reviewSql, [2, 7, 5, 4002, null]); // a NULL enquiry never collides with another NULL
        await expect(db.query(reviewSql, [2, 7, 9, null, 5001])).rejects.toSatisfy((e: unknown) => code(e) === '23505');
    });

    it('12 concurrent inserts for one order line leave exactly one row (real race on the real index)', async (ctx) => {
        if (!canSkipForeignKeys) return ctx.skip();
        const results = await Promise.allSettled(Array.from({ length: 12 }, () => db.query(reviewSql, [2, 7, 5, 4100, null])));
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter(r => r.status === 'rejected').every(r => code((r as PromiseRejectedResult).reason) === '23505')).toBe(true);
        expect((await db.query(`select count(*)::int as n from product_review where "orderLineId" = 4100`))[0].n).toBe(1);
    });

    it('reporting twice is a no-op with ON CONFLICT DO NOTHING, and a new reporter is counted', async (ctx) => {
        if (!canSkipForeignKeys) return ctx.skip();
        const [{ id }] = await db.query(`${reviewSql} RETURNING id`, [2, 7, 5, 4200, null]);
        const insert = (reporter: number) => db.query(`INSERT INTO product_review_report ("reviewId","reporterCustomerId","reason") VALUES ($1,$2,'SPAM') ON CONFLICT DO NOTHING RETURNING id`, [id, reporter]);
        expect((await insert(8)).length).toBe(1);
        expect((await insert(8)).length).toBe(0);
        expect((await insert(9)).length).toBe(1);
        expect((await db.query(`select count(*)::int as n from product_review_report where "reviewId" = $1`, [id]))[0].n).toBe(2);
    });

    it('defaults: a new review is PENDING, unlocked and has no reply', async (ctx) => {
        if (!canSkipForeignKeys) return ctx.skip();
        const [row] = await db.query(`${reviewSql} RETURNING state, "platformDecisionLocked", "replyBody"`, [2, 7, 5, 4300, null]);
        expect(row).toEqual({ state: 'PENDING', platformDecisionLocked: false, replyBody: null });
    });

    it('attendance evidence: one row per attendance id, a repeat is ignored, many rows per order line are allowed', async (ctx) => {
        if (!canSkipForeignKeys) return ctx.skip();
        const insert = (attendanceId: string, line: number, seconds: number) =>
            db.query(
                `INSERT INTO review_attendance_evidence ("attendanceId","customerId","orderLineId","productId","channelId","sessionRef","attendedSeconds","occurredAt")
                 VALUES ($1,5,$2,7,2,'meeting-1',$3,now()) ON CONFLICT DO NOTHING RETURNING id`,
                [attendanceId, line, seconds],
            );
        expect((await insert('att-a', 9000, 300)).length).toBe(1);
        expect((await insert('att-a', 9000, 300)).length).toBe(0);
        expect((await insert('att-b', 9000, 400)).length).toBe(1);
        const [{ total, n }] = await db.query(`select sum("attendedSeconds")::int as total, count(*)::int as n from review_attendance_evidence where "orderLineId" = 9000`);
        expect({ total, n }).toEqual({ total: 700, n: 2 });
    });

    it('`down` removes every review table, and `up` brings them back', async () => {
        const count = async (like: string) =>
            (await db.query(`select count(*)::int as n from information_schema.tables where table_name like '${like}'`))[0].n as number;
        // Later migrations (other plugins) sit on top of these, so undo until both are gone; the cap only stops a runaway loop.
        for (let i = 0; i < 50 && ((await count('product_review%')) > 0 || (await count('review_attendance_evidence')) > 0); i++) {
            await db.undoLastMigration({ transaction: 'each' });
        }
        expect(await count('product_review%')).toBe(0);
        expect(await count('review_attendance_evidence')).toBe(0);
        await db.runMigrations({ transaction: 'each' });
        expect(await count('product_review%')).toBe(4);
        expect(await count('review_attendance_evidence')).toBe(1);
    });
});
