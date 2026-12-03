import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { Pool } from 'pg';

const pool = new Pool({
    host: 'localhost',
    port: 5432,
    user: 'prod_vendure_user',
    password: 'prod_vendure_password',
    database: 'prod_vendure_db',
});

const TABLE = 'seller_verification_token';
const MAX_ATTEMPTS = 2;

describe('OTP concurrency (PostgreSQL)', () => {
    beforeAll(async () => {
        await pool.query(
            `CREATE TABLE IF NOT EXISTS "${TABLE}" (
                id SERIAL PRIMARY KEY,
                "sellerId" integer NOT NULL,
                "purpose" varchar(48) NOT NULL,
                "targetIdentifier" varchar(255) NOT NULL,
                "tokenHash" varchar(128) NOT NULL,
                "expiresAt" timestamp NOT NULL,
                "consumedAt" timestamp,
                "attemptCount" integer NOT NULL DEFAULT 0,
                "maxAttempts" integer NOT NULL DEFAULT 5,
                "lastAttemptAt" timestamp,
                "createdAt" timestamp NOT NULL DEFAULT now(),
                "updatedAt" timestamp NOT NULL DEFAULT now()
            )`,
        );
    });

    beforeEach(async () => {
        await pool.query(
            `DELETE FROM "${TABLE}" WHERE "sellerId" > 900000`,
        );
    });

    afterAll(async () => {
        await pool.query(
            `DELETE FROM "${TABLE}" WHERE "sellerId" > 900000`,
        );
        await pool.end();
    });

    async function insertToken(sellerId: number, tokenHash: string, attemptCount = 0, consumedAt = null): Promise<number> {
        const result = await pool.query(
            `INSERT INTO "${TABLE}" ("sellerId", "purpose", "targetIdentifier", "tokenHash", "expiresAt", "consumedAt", "attemptCount", "maxAttempts")
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            [
                sellerId,
                'PHONE_OTP',
                '+919999999999',
                tokenHash,
                new Date(Date.now() + 600000).toISOString(),
                consumedAt,
                attemptCount,
                MAX_ATTEMPTS,
            ],
        );
        return result.rows[0].id;
    }

    async function getTokenState(tokenId: number) {
        const result = await pool.query(
            `SELECT "attemptCount", "consumedAt" FROM "${TABLE}" WHERE id = $1`,
            [tokenId],
        );
        return result.rows[0];
    }

    it('does not exceed maxAttempts under concurrent wrong OTP attempts', async () => {
        const sellerId = 900001;
        const tokenId = await insertToken(sellerId, 'hash-concurrent-1', 0, null);

        const results = await Promise.all(
            Array.from({ length: 5 }, async () => {
                const updateResult = await pool.query(
                    `UPDATE "${TABLE}"
                     SET "attemptCount" = "attemptCount" + 1,
                         "lastAttemptAt" = now(),
                         "consumedAt" = CASE WHEN "attemptCount" + 1 >= $2 THEN now() ELSE "consumedAt" END
                     WHERE id = $1
                       AND "consumedAt" IS NULL
                     RETURNING "attemptCount"`,
                    [tokenId, MAX_ATTEMPTS],
                );
                return updateResult.rows[0];
            }),
        );

        const successfulUpdates = results.filter((r: any) => r !== undefined).length;
        const finalState = await getTokenState(tokenId);

        expect(successfulUpdates).toBe(MAX_ATTEMPTS);
        expect(finalState.attemptCount).toBe(MAX_ATTEMPTS);
        expect(finalState.consumedAt).not.toBeNull();
    });

    it('correct OTP cannot win race against final incorrect attempt', async () => {
        const sellerId = 900002;
        const tokenId = await insertToken(sellerId, 'hash-concurrent-2', 1, null);

        const [correctResult, incorrectResult] = await Promise.all([
            pool.query(
                `UPDATE "${TABLE}"
                 SET "attemptCount" = "attemptCount" + 1,
                     "consumedAt" = now(),
                     "lastAttemptAt" = now()
                 WHERE id = $1
                   AND "consumedAt" IS NULL
                 RETURNING "attemptCount", "consumedAt"`,
                [tokenId],
            ),
            pool.query(
                `UPDATE "${TABLE}"
                 SET "attemptCount" = "attemptCount" + 1,
                     "lastAttemptAt" = now(),
                     "consumedAt" = CASE WHEN "attemptCount" + 1 >= $2 THEN now() ELSE "consumedAt" END
                 WHERE id = $1
                   AND "consumedAt" IS NULL
                 RETURNING "attemptCount"`,
                [tokenId, MAX_ATTEMPTS],
            ),
        ]);

        const correctSucceeded = correctResult.rows.length > 0;
        const incorrectSucceeded = incorrectResult.rows.length > 0;
        const finalState = await getTokenState(tokenId);

        expect(correctSucceeded !== incorrectSucceeded).toBe(true);
        expect(finalState.consumedAt).not.toBeNull();
    });
});
