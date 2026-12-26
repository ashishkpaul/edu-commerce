import { describe, expect, it } from 'vitest';
import { resolveE2eDatabase, UnsafeE2eDatabaseError } from '../pg-guard';

const ok = { E2E_PG_ADMIN_URL: 'postgres://postgres:pw@localhost:55432/postgres' };

describe('resolveE2eDatabase', () => {
    it('accepts localhost and returns the connection', () => {
        expect(resolveE2eDatabase(ok)).toEqual({ host: 'localhost', port: 55432, username: 'postgres', password: 'pw' });
    });
    it('accepts a unix socket directory given as ?host=', () => {
        const c = resolveE2eDatabase({ E2E_PG_ADMIN_URL: 'postgres://postgres:pw@localhost:55432/postgres?host=/tmp' });
        expect(c.host).toBe('/tmp');
    });
    it('refuses when the variable is missing', () => {
        expect(() => resolveE2eDatabase({})).toThrow(UnsafeE2eDatabaseError);
    });
    it('refuses a remote host', () => {
        expect(() => resolveE2eDatabase({ E2E_PG_ADMIN_URL: 'postgres://u:p@db.example.com:5432/postgres' })).toThrow(/non-local/);
        expect(() => resolveE2eDatabase({ E2E_PG_ADMIN_URL: 'postgres://u:p@10.0.0.5:5432/postgres' })).toThrow(/non-local/);
    });
    it('refuses a production environment or a shared queue', () => {
        expect(() => resolveE2eDatabase({ ...ok, APP_ENV: 'production' })).toThrow(/production/);
        expect(() => resolveE2eDatabase({ ...ok, REDIS_HOST: 'redis.internal' })).toThrow(/REDIS_HOST/);
    });
    it('refuses a non-postgres URL and garbage', () => {
        expect(() => resolveE2eDatabase({ E2E_PG_ADMIN_URL: 'mysql://u:p@localhost/x' })).toThrow(/postgres/);
        expect(() => resolveE2eDatabase({ E2E_PG_ADMIN_URL: 'not a url' })).toThrow(/valid URL/);
    });
    it('does not read application database variables', () => {
        expect(() => resolveE2eDatabase({ DB_HOST: 'localhost', DB_NAME: 'x' })).toThrow(/E2E_PG_ADMIN_URL/);
    });
});
