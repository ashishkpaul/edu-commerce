import { UserInputError } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { resolveBigBlueButtonOptions } from '../bigbluebutton.options';
import { BbbServer } from '../entities/bbb-server.entity';
import { BbbSecretCipherService } from '../services/bbb-secret-cipher.service';
import { BbbServerService } from '../services/bbb-server.service';

const KEY = 'k'.repeat(40);
const SECRET = 'bbb-shared-secret-1234567890';
const ctx = {} as never;

/** An in-memory stand-in for the BbbServer repository: enough of find/findOne/save for the service. */
function setup(options = { serverSecretEncryptionKey: KEY as string | undefined, allowInsecureServerUrls: false }) {
    const rows: BbbServer[] = [];
    let nextId = 1;
    const matches = (row: BbbServer, where: Record<string, unknown> = {}) =>
        Object.entries(where).every(([key, value]) => (row as unknown as Record<string, unknown>)[key] === value);
    const repo = {
        find: async (opts: { where?: Record<string, unknown>; order?: unknown; take?: number } = {}) =>
            rows.filter(r => matches(r, opts.where)).sort((a, b) => Number(a.id) - Number(b.id)).slice(0, opts.take ?? rows.length),
        findOne: async (opts: { where: Record<string, unknown> }) => rows.find(r => matches(r, opts.where)) ?? null,
        save: async (row: BbbServer) => {
            if (!row.id) {
                row.id = nextId++;
                row.createdAt = new Date();
                rows.push(row);
            }
            row.updatedAt = new Date();
            return row;
        },
    };
    const connection = { getRepository: () => repo } as never;
    const resolved = resolveBigBlueButtonOptions(options);
    const service = new BbbServerService(connection, new BbbSecretCipherService(resolved), resolved);
    return { service, rows };
}

const input = (overrides = {}) => ({
    name: 'Primary',
    apiUrl: 'https://bbb.example.com/bigbluebutton/api/',
    secret: SECRET,
    ...overrides,
});

describe('BbbServerService', () => {
    it('stores the secret encrypted and returns a view without it', async () => {
        const { service, rows } = setup();
        const view = await service.create(ctx, input());
        expect(view).toMatchObject({
            name: 'Primary',
            apiUrl: 'https://bbb.example.com/bigbluebutton/api',
            checksumAlgorithm: 'sha256',
            enabled: true,
            hasSecret: true,
        });
        expect(JSON.stringify(view)).not.toContain(SECRET);
        expect(Object.keys(view)).not.toContain('secretEncrypted');
        expect(rows[0].secretEncrypted).not.toContain(SECRET);
        expect(rows[0].secretEncrypted.startsWith('v1:')).toBe(true);
    });

    it('list and get never expose the encrypted secret either', async () => {
        const { service } = setup();
        const created = await service.create(ctx, input());
        const [listed] = await service.list(ctx);
        const fetched = await service.get(ctx, created.id);
        for (const view of [listed, fetched]) {
            expect(Object.keys(view as object)).not.toContain('secretEncrypted');
            expect(JSON.stringify(view)).not.toContain('v1:');
        }
    });

    it('rejects bad input with a user error', async () => {
        const { service } = setup();
        await expect(service.create(ctx, input({ name: '  ' }))).rejects.toBeInstanceOf(UserInputError);
        await expect(service.create(ctx, input({ apiUrl: 'http://bbb.example.com/api' }))).rejects.toBeInstanceOf(UserInputError);
        await expect(service.create(ctx, input({ secret: 'short' }))).rejects.toBeInstanceOf(UserInputError);
        await expect(service.create(ctx, input({ checksumAlgorithm: 'md5' }))).rejects.toBeInstanceOf(UserInputError);
    });

    it('does not echo a rejected secret in the error', async () => {
        const { service } = setup();
        await expect(service.create(ctx, input({ secret: 'tiny' }))).rejects.toSatisfy(
            (e: Error) => !e.message.includes('tiny'),
        );
    });

    it('allows http only when development allows insecure URLs', async () => {
        const { service } = setup({ serverSecretEncryptionKey: KEY, allowInsecureServerUrls: true });
        await expect(service.create(ctx, input({ apiUrl: 'http://localhost:8090/bigbluebutton/api' }))).resolves.toMatchObject({
            apiUrl: 'http://localhost:8090/bigbluebutton/api',
        });
    });

    it('refuses a duplicate name', async () => {
        const { service } = setup();
        await service.create(ctx, input());
        await expect(service.create(ctx, input())).rejects.toThrow('already exists');
    });

    it('fails with an operator message, not a guess, when the master key is missing', async () => {
        const { service } = setup({ serverSecretEncryptionKey: undefined, allowInsecureServerUrls: false });
        await expect(service.create(ctx, input())).rejects.toThrow('BBB_SERVER_SECRET_ENCRYPTION_KEY');
    });

    it('updates fields without touching the secret, and re-keys through setSecret only', async () => {
        const { service, rows } = setup();
        const created = await service.create(ctx, input());
        const before = rows[0].secretEncrypted;
        const updated = await service.update(ctx, { id: created.id, name: 'Renamed', enabled: false, checksumAlgorithm: 'sha512' });
        expect(updated).toMatchObject({ name: 'Renamed', enabled: false, checksumAlgorithm: 'sha512' });
        expect(rows[0].secretEncrypted).toBe(before);

        await service.setSecret(ctx, created.id, 'a-different-secret-0987654321');
        expect(rows[0].secretEncrypted).not.toBe(before);
        expect((await service.getCredentials(ctx, created.id)).secret).toBe('a-different-secret-0987654321');
    });

    it('getCredentials decrypts for a signed call and nothing else returns the secret', async () => {
        const { service } = setup();
        const created = await service.create(ctx, input());
        await expect(service.getCredentials(ctx, created.id)).resolves.toMatchObject({
            id: created.id,
            secret: SECRET,
            checksumAlgorithm: 'sha256',
            apiUrl: 'https://bbb.example.com/bigbluebutton/api',
        });
    });

    it('picks the enabled server with the lowest id for new meetings', async () => {
        const { service } = setup();
        const first = await service.create(ctx, input({ name: 'A', enabled: false }));
        const second = await service.create(ctx, input({ name: 'B' }));
        await service.create(ctx, input({ name: 'C' }));
        expect((await service.pickServerForNewMeeting(ctx))?.id).toBe(second.id);
        await service.update(ctx, { id: first.id, enabled: true });
        expect((await service.pickServerForNewMeeting(ctx))?.id).toBe(first.id);
    });

    it('returns nothing to pick when no server is enabled', async () => {
        const { service } = setup();
        const created = await service.create(ctx, input());
        await service.update(ctx, { id: created.id, enabled: false });
        expect(await service.pickServerForNewMeeting(ctx)).toBeUndefined();
    });
});
