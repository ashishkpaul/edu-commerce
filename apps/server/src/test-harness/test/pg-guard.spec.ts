import { describe, expect, it } from 'vitest';
import { assertDedicatedE2eRole, resolveE2eDatabase, UnsafeE2eDatabaseError } from '../pg-guard';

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

describe('resolveE2eDatabase: unusual forms are refused (fail closed)', () => {
    const refused = [
        'postgres://u:p@[::ffff:127.0.0.1]:5432/postgres', // IPv4-mapped IPv6
        'postgres://u:p@127.0.0.2:5432/postgres',
        'postgres://u:p@127.1:5432/postgres',
        'postgres://u:p@0.0.0.0:5432/postgres',
        'postgres://u:p@localhost.example.com:5432/postgres',
        'postgres://localhost:p@evil.example.com:5432/postgres', // user-info that looks local
        'postgres://u:p@localhost:5432/postgres?host=db.example.com',
        'postgres://u:p@localhost:5432/postgres?hostaddr=10.0.0.5',
        'postgres://u:p@localhost:5432/postgres?service=prod',
        'postgres://u:p@localhost:5432/postgres?host=localhost,db.example.com',
    ];
    for (const url of refused) {
        it(`refuses ${url.replace(/:[^:@/]*@/, ':***@')}`, () => {
            expect(() => resolveE2eDatabase({ E2E_PG_ADMIN_URL: url })).toThrow(UnsafeE2eDatabaseError);
        });
    }
    it('accepts the exact loopback spellings', () => {
        for (const host of ['localhost', '127.0.0.1', '[::1]']) {
            expect(resolveE2eDatabase({ E2E_PG_ADMIN_URL: `postgres://u:p@${host}:5432/postgres` }).host).toBeTruthy();
        }
    });
});

describe('assertDedicatedE2eRole', () => {
    it('accepts a non-superuser with CREATEDB', () => {
        expect(() => assertDedicatedE2eRole({ rolsuper: false, rolcreatedb: true })).not.toThrow();
    });
    it('refuses a superuser', () => {
        expect(() => assertDedicatedE2eRole({ rolsuper: true, rolcreatedb: true })).toThrow(/superuser/);
    });
    it('refuses a role that cannot create databases', () => {
        expect(() => assertDedicatedE2eRole({ rolsuper: false, rolcreatedb: false })).toThrow(/CREATEDB/);
    });
});
