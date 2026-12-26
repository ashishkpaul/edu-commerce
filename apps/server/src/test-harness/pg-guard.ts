/**
 * Safety guard for end-to-end tests that run a real Vendure server.
 *
 * `@vendure/testing`'s PostgreSQL initializer DROPs and re-CREATEs a database named
 * `e2e_<test file name>` and sets `synchronize: true` on it. That is acceptable only on a
 * disposable local PostgreSQL. This guard reads the connection from `E2E_PG_ADMIN_URL` (a role
 * that can create databases) and refuses anything that is not clearly local, so a copied
 * `.env` can never point the harness at a shared or production database.
 *
 * It never reads DB_HOST, DB_NAME or any application database variable on purpose.
 */

export interface E2eDatabaseConnection {
    host: string;
    port: number;
    username: string;
    password: string;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export class UnsafeE2eDatabaseError extends Error {}

export function resolveE2eDatabase(env: Record<string, string | undefined>): E2eDatabaseConnection {
    const raw = env.E2E_PG_ADMIN_URL;
    if (!raw) {
        throw new UnsafeE2eDatabaseError(
            'E2E_PG_ADMIN_URL is not set. Point it at a disposable local PostgreSQL, for example ' +
                'postgres://postgres:<password>@localhost:5432/postgres',
        );
    }
    if (env.APP_ENV === 'production' || env.NODE_ENV === 'production') {
        throw new UnsafeE2eDatabaseError('Refusing to run end-to-end tests with a production environment.');
    }
    if (env.REDIS_HOST) {
        throw new UnsafeE2eDatabaseError(
            'REDIS_HOST is set. End-to-end tests must not use a shared queue; unset it for this run.',
        );
    }
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new UnsafeE2eDatabaseError('E2E_PG_ADMIN_URL is not a valid URL.');
    }
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
        throw new UnsafeE2eDatabaseError('E2E_PG_ADMIN_URL must be a postgres:// URL.');
    }
    // A Unix-socket directory may be given as ?host=/tmp (the form the other integration tests use).
    const socketDir = url.searchParams.get('host');
    const host = socketDir ?? decodeURIComponent(url.hostname);
    const isSocket = host.startsWith('/');
    if (!isSocket && !LOCAL_HOSTS.has(host.toLowerCase())) {
        throw new UnsafeE2eDatabaseError(
            `Refusing non-local PostgreSQL host "${host}". End-to-end tests drop and recreate databases.`,
        );
    }
    return {
        host,
        port: url.port ? Number(url.port) : 5432,
        username: decodeURIComponent(url.username || 'postgres'),
        password: decodeURIComponent(url.password),
    };
}
