import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { copyAssets, formatSummary, listLocalFiles, main, pullAssets, verifyAssets } from '../s3-asset-sync';
import { LiveCheckConfig } from '../s3-live-check';

import { FakeS3Server } from './fake-s3-server';

const BUCKET = 'saa9vi-sync-test';
const ACCESS_KEY = 'AKIASYNCTEST';
const SECRET = 'sync-test-secret-value';

describe('S3 asset copy and verify', () => {
    let server: FakeS3Server;
    let root: string;

    const config = (): LiveCheckConfig => ({
        bucket: BUCKET,
        region: 'ap-mumbai-1',
        endpoint: server.endpoint,
        forcePathStyle: true,
        accessKeyId: ACCESS_KEY,
        secretAccessKey: SECRET,
    });
    const write = (relative: string, content: string | Buffer) => {
        const target = path.join(root, relative);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, content);
    };

    beforeEach(async () => {
        server = new FakeS3Server({ bucket: BUCKET, accessKeyId: ACCESS_KEY, secretAccessKey: SECRET });
        await server.start();
        root = mkdtempSync(path.join(os.tmpdir(), 'assets-'));
        write('source/6f/photo.png', Buffer.alloc(3000, 1));
        write('source/6f/My Photo (1)+é.jpg', Buffer.alloc(2000, 2));
        write('preview/0d/photo__preview.png', Buffer.alloc(500, 3));
        write('source/ab/big.pdf', Buffer.alloc(11 * 1024 * 1024, 4));
        write('cache/source/6f/photo.png__w100', Buffer.alloc(10, 9));
    });
    afterEach(async () => {
        await server.stop();
        rmSync(root, { recursive: true, force: true });
    });

    it('lists local files with the keys Vendure uses and leaves out the resized-image cache', async () => {
        const files = await listLocalFiles(root);
        expect(files.map(f => f.key)).toEqual([
            'preview/0d/photo__preview.png',
            'source/6f/My Photo (1)+é.jpg',
            'source/6f/photo.png',
            'source/ab/big.pdf',
        ]);
    });

    it('copies every file under its exact key with a content type, then verifies a clean match', async () => {
        const copied = await copyAssets(config(), root);
        expect(copied).toMatchObject({ copied: 4, skippedSame: 0, conflicts: 0, errors: 0 });
        expect([...server.objects.keys()].sort()).toEqual([
            'preview/0d/photo__preview.png',
            'source/6f/My Photo (1)+é.jpg',
            'source/6f/photo.png',
            'source/ab/big.pdf',
        ]);
        expect(server.objects.get('source/6f/photo.png')?.contentType).toBe('image/png');
        expect(server.objects.get('source/ab/big.pdf')?.contentType).toBe('application/pdf');
        expect(server.objects.get('source/ab/big.pdf')?.body.length).toBe(11 * 1024 * 1024);

        const verified = await verifyAssets(config(), root);
        expect(verified).toMatchObject({ present: 4, missing: 0, sizeMismatch: 0, hashed: 4, hashMismatch: 0, errors: 0 });
        expect(formatSummary('verify', verified).slice(-1)[0]).toBe('RESULT: PASS');
    });

    it('is safe to run twice: a second copy uploads nothing', async () => {
        await copyAssets(config(), root);
        const putsBefore = server.count('PUT');
        const again = await copyAssets(config(), root);
        expect(again).toMatchObject({ copied: 0, skippedSame: 4 });
        expect(server.count('PUT')).toBe(putsBefore);
    });

    it('does not overwrite a different object unless asked, and never deletes', async () => {
        server.objects.set('source/6f/photo.png', { body: Buffer.alloc(10, 7), contentType: 'image/png' });
        server.objects.set('source/zz/extra.png', { body: Buffer.alloc(5), contentType: 'image/png' });
        const result = await copyAssets(config(), root);
        expect(result.conflicts).toBe(1);
        expect(server.objects.get('source/6f/photo.png')?.body.length).toBe(10);
        expect(server.objects.has('source/zz/extra.png')).toBe(true);
        expect(server.count('DELETE')).toBe(0);
        expect(formatSummary('copy', result).slice(-1)[0]).toMatch(/FAIL/);

        const forced = await copyAssets(config(), root, { overwrite: true });
        expect(forced.copied).toBe(1);
        expect(server.objects.get('source/6f/photo.png')?.body.length).toBe(3000);
    });

    it('verify finds a missing object, a size difference and a same-size corruption', async () => {
        await copyAssets(config(), root);
        server.objects.delete('preview/0d/photo__preview.png');
        server.objects.set('source/6f/photo.png', { body: Buffer.alloc(3000, 99), contentType: 'image/png' }); // same size, other bytes
        server.objects.set('source/6f/My Photo (1)+é.jpg', { body: Buffer.alloc(1999, 2), contentType: 'image/jpeg' });
        const result = await verifyAssets(config(), root);
        expect(result).toMatchObject({ missing: 1, sizeMismatch: 1, hashMismatch: 1, present: 3 });
        expect(formatSummary('verify', result).slice(-1)[0]).toMatch(/FAIL/);
    });

    it('verify with --sample 0 compares sizes only, and verify never writes', async () => {
        await copyAssets(config(), root);
        const putsBefore = server.count('PUT') + server.count('POST') + server.count('DELETE');
        const result = await verifyAssets(config(), root, { sample: 0 });
        expect(result.hashed).toBe(0);
        expect(server.count('PUT') + server.count('POST') + server.count('DELETE')).toBe(putsBefore);
    });

    it('pull restores missing files into an empty folder and never overwrites or deletes local files', async () => {
        await copyAssets(config(), root);
        server.objects.set('live-check/old/test.bin', { body: Buffer.alloc(3) });
        const restore = mkdtempSync(path.join(os.tmpdir(), 'restore-'));
        try {
            const first = await pullAssets(config(), restore);
            expect(first).toMatchObject({ copied: 4, skippedSame: 0, errors: 0 });
            expect(existsSync(path.join(restore, 'live-check'))).toBe(false);
            expect(readFileSync(path.join(restore, 'source/6f/photo.png')).equals(Buffer.alloc(3000, 1))).toBe(true);
            expect(readFileSync(path.join(restore, 'source/ab/big.pdf')).length).toBe(11 * 1024 * 1024);
            // A restored tree verifies against the bucket.
            expect(await verifyAssets(config(), restore)).toMatchObject({ present: 4, missing: 0, hashMismatch: 0 });

            writeFileSync(path.join(restore, 'source/6f/photo.png'), 'local edit');
            const second = await pullAssets(config(), restore);
            expect(second).toMatchObject({ copied: 0, skippedSame: 4 });
            expect(readFileSync(path.join(restore, 'source/6f/photo.png'), 'utf8')).toBe('local edit');
            expect(server.count('DELETE')).toBe(0);
        } finally {
            rmSync(restore, { recursive: true, force: true });
        }
    });

    it('pull refuses a key that would escape the target folder', async () => {
        server.objects.set('../escape.txt', { body: Buffer.alloc(2) });
        const restore = mkdtempSync(path.join(os.tmpdir(), 'restore-'));
        try {
            const result = await pullAssets(config(), restore);
            expect(result.errors).toBe(1);
            expect(existsSync(path.join(path.dirname(restore), 'escape.txt'))).toBe(false);
        } finally {
            rmSync(restore, { recursive: true, force: true });
        }
    });

    describe('command line', () => {
        const env = () => ({
            S3_BUCKET: BUCKET,
            S3_REGION: 'ap-mumbai-1',
            S3_ENDPOINT: 'https://example.invalid',
            S3_ACCESS_KEY_ID: ACCESS_KEY,
            S3_SECRET_ACCESS_KEY: SECRET,
        });

        it('refuses to copy without the bucket confirmation and prints no values', async () => {
            const lines: string[] = [];
            const code = await main(['copy', '--local-dir', root], env(), line => lines.push(line));
            expect(code).toBe(2);
            const output = lines.join('\n');
            expect(output).toMatch(/S3_ASSETS_COPY_CONFIRM_BUCKET/);
            expect(output).not.toContain(SECRET);
            expect(output).not.toContain(ACCESS_KEY);
        });

        it('refuses a confirmation that names another bucket', async () => {
            const code = await main(['copy', '--local-dir', root], { ...env(), S3_ASSETS_COPY_CONFIRM_BUCKET: 'saa9vi-production' }, () => undefined);
            expect(code).toBe(2);
        });

        it('needs a mode and a local directory', async () => {
            expect(await main([], env(), () => undefined)).toBe(2);
            expect(await main(['verify'], env(), () => undefined)).toBe(2);
        });

        it('prints counts, not keys, unless --show-keys is given', async () => {
            // Unreachable endpoint: every file errors, so the run fails and shows how problems are reported.
            const lines: string[] = [];
            const code = await main(['verify', '--local-dir', root], { ...env(), S3_ENDPOINT: server.endpoint.replace('http:', 'https:') }, line => lines.push(line));
            expect(code).toBe(1);
            expect(lines.join('\n')).not.toContain('photo.png');
            expect(lines.join('\n')).toMatch(/errors: 4/);
        });
    });
});
