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

// Exact, fail-closed allow-list. Other spellings of loopback (127.0.0.2, ::ffff:127.0.0.1, 127.1, 0.0.0.0)
// are refused on purpose: ask for `localhost` or `127.0.0.1` instead of guessing what an address resolves to.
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
    // libpq lets `hostaddr` override the host that is checked below, so it is not accepted at all.
    if (url.searchParams.has('hostaddr') || url.searchParams.has('service')) {
        throw new UnsafeE2eDatabaseError('E2E_PG_ADMIN_URL must not use hostaddr or service.');
    }
    // A Unix-socket directory may be given as ?host=/tmp (the form the other integration tests use).
    const socketDir = url.searchParams.get('host');
    const host = socketDir ?? decodeURIComponent(url.hostname);
    if (host.includes(',')) {
        throw new UnsafeE2eDatabaseError('E2E_PG_ADMIN_URL must name exactly one host.');
    }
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

export interface E2eRoleInfo {
    rolsuper: boolean;
    rolcreatedb: boolean;
}

/**
 * The harness role must be a dedicated, non-superuser role that can create databases. A superuser (or a
 * role that owns application databases) could drop far more than the `e2e_*` databases the initializer
 * intends to, so a mistake or a name collision would be destructive. Use a dedicated PostgreSQL instance
 * or at least a dedicated role (see README).
 */
export function assertDedicatedE2eRole(role: E2eRoleInfo): void {
    if (role.rolsuper) {
        throw new UnsafeE2eDatabaseError(
            'The end-to-end role is a PostgreSQL superuser. Use a dedicated role: CREATE ROLE e2e LOGIN CREATEDB PASSWORD \'...\' NOSUPERUSER.',
        );
    }
    if (!role.rolcreatedb) {
        throw new UnsafeE2eDatabaseError('The end-to-end role needs the CREATEDB attribute (and nothing more).');
    }
}
