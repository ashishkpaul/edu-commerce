import { Client } from 'pg';
import { assertDedicatedE2eRole, resolveE2eDatabase } from './pg-guard';

/**
 * Runs once before any end-to-end file. Refuses to continue unless the connection is local (pg-guard)
 * and the role is a dedicated non-superuser that can create databases.
 */
export default async function globalSetup(): Promise<void> {
    const db = resolveE2eDatabase(process.env);
    const client = new Client({ host: db.host, port: db.port, user: db.username, password: db.password, database: 'postgres' });
    await client.connect();
    try {
        const { rows } = await client.query<{ rolsuper: boolean; rolcreatedb: boolean }>(
            'SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user',
        );
        assertDedicatedE2eRole(rows[0]);
    } finally {
        await client.end();
    }
}
