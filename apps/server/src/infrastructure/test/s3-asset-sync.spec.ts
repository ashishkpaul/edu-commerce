import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkManifest, chooseSample, copyAssets, formatSummary, listLocalFiles, main, pullAssets, verifyAssets, writeManifest } from '../s3-asset-sync';
import { LiveCheckConfig } from '../s3-live-check';

import { FakeS3Options, FakeS3Server } from './fake-s3-server';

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

    const allFilesIn = (dir: string): string[] =>
        readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? allFilesIn(path.join(dir, e.name)) : [path.join(dir, e.name)]));

    const startServer = async (options: Partial<FakeS3Options> = {}) => {
        server = new FakeS3Server({ bucket: BUCKET, accessKeyId: ACCESS_KEY, secretAccessKey: SECRET, ...options });
        await server.start();
    };

    beforeEach(async () => {
        await startServer();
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

    it('copy does not treat a same-size object with different content as already present', async () => {
        server.objects.set('source/6f/photo.png', { body: Buffer.alloc(3000, 99), contentType: 'image/png' }); // same size, other bytes
        const result = await copyAssets(config(), root);
        expect(result.conflicts).toBe(1);
        expect(result.problemKeys).toEqual(['source/6f/photo.png']);
        expect(server.objects.get('source/6f/photo.png')?.body.equals(Buffer.alloc(3000, 99))).toBe(true); // not overwritten
        expect(formatSummary('copy', result).slice(-1)[0]).toMatch(/FAIL/);

        const forced = await copyAssets(config(), root, { overwrite: true });
        expect(forced.copied).toBe(1);
        expect(server.objects.get('source/6f/photo.png')?.body.equals(Buffer.alloc(3000, 1))).toBe(true);
    });

    it('copy skips an object only after comparing its SHA-256 with the local file', async () => {
        await copyAssets(config(), root);
        const again = await copyAssets(config(), root);
        expect(again).toMatchObject({ skippedSame: 4, copied: 0, conflicts: 0, hashed: 4 });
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

    it('a sampled verify is reproducible from its seed and says it is not full evidence', async () => {
        await copyAssets(config(), root);
        const first = await verifyAssets(config(), root, { sample: 2, seed: 42 });
        const second = await verifyAssets(config(), root, { sample: 2, seed: 42 });
        expect(first.hashed).toBe(2);
        expect(first.seed).toBe(42);
        expect(chooseSample(['a', 'b', 'c', 'd', 'e'], 2, 42)).toEqual(chooseSample(['e', 'd', 'c', 'b', 'a'], 2, 42));
        expect(second.hashed).toBe(2);
        const lines = formatSummary('verify', first);
        expect(lines.join('\n')).toMatch(/Full SHA-256 comparison: NO \(sampled run, seed 42/);
        expect(lines.slice(-1)[0]).toMatch(/sample only.*not acceptable for the cutover/);

        const full = await verifyAssets(config(), root);
        expect(full.sampled).toBe(false);
        expect(formatSummary('verify', full).join('\n')).toMatch(/Full SHA-256 comparison: yes/);
        expect(formatSummary('verify', full).slice(-1)[0]).toBe('RESULT: PASS');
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
        const restore = mkdtempSync(path.join(os.tmpdir(), 'restore-'));
        try {
            const first = await pullAssets(config(), restore);
            expect(first).toMatchObject({ copied: 4, skippedSame: 0, errors: 0 });
            expect(allFilesIn(restore).some(f => f.endsWith('.tmp'))).toBe(false);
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

    describe('pull safety', () => {
        let restore: string;
        beforeEach(() => {
            restore = mkdtempSync(path.join(os.tmpdir(), 'restore-'));
        });
        afterEach(() => {
            rmSync(restore, { recursive: true, force: true });
        });
        const allFiles = (dir: string): string[] =>
            readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));

        it('an interrupted download leaves neither a partial file nor a temporary file', async () => {
            await copyAssets(config(), root);
            await server.stop();
            await startServer({ truncateGets: true });
            server.objects.set('source/6f/photo.png', { body: Buffer.alloc(3000, 1), contentType: 'image/png' });
            const result = await pullAssets(config(), restore);
            expect(result.copied).toBe(0);
            expect(result.errors).toBe(1);
            expect(allFiles(restore)).toEqual([]);
        });

        it('never follows a symbolic link in the target tree', async () => {
            const outside = mkdtempSync(path.join(os.tmpdir(), 'outside-'));
            try {
                await copyAssets(config(), root);
                symlinkSync(outside, path.join(restore, 'source'));
                const result = await pullAssets(config(), restore);
                expect(result.errors).toBe(3); // the three keys under source/
                expect(result.copied).toBe(1); // preview/ is a normal folder
                expect(readdirSync(outside)).toEqual([]);
            } finally {
                rmSync(outside, { recursive: true, force: true });
            }
        });

        it('leaves a symbolic link at the file position alone instead of writing through it', async () => {
            const outside = mkdtempSync(path.join(os.tmpdir(), 'outside-'));
            try {
                await copyAssets(config(), root);
                mkdirSync(path.join(restore, 'preview/0d'), { recursive: true });
                symlinkSync(path.join(outside, 'target.png'), path.join(restore, 'preview/0d/photo__preview.png'));
                const result = await pullAssets(config(), restore);
                expect(result.skippedSame).toBe(1);
                expect(readdirSync(outside)).toEqual([]);
            } finally {
                rmSync(outside, { recursive: true, force: true });
            }
        });

        it('refuses keys that are not plain relative paths', async () => {
            for (const key of ['a//b.png', 'dir\\file.png', 'x/./y.png', 'x/../y.png', '/abs.png']) {
                server.objects.set(key, { body: Buffer.alloc(2) });
            }
            const result = await pullAssets(config(), restore);
            expect(result.errors).toBe(5);
            expect(allFiles(restore)).toEqual([]);
        });

        it('downloads live-check/ keys like any other unless asked to skip them, and warns', async () => {
            server.objects.set('live-check/photos/real.png', { body: Buffer.alloc(4, 5) });
            server.objects.set('source/ab/ok.png', { body: Buffer.alloc(4, 6) });
            const all = await pullAssets(config(), restore);
            expect(all).toMatchObject({ copied: 2, liveCheckKeys: 1, skippedLiveCheck: 0, errors: 0 });
            expect(existsSync(path.join(restore, 'live-check/photos/real.png'))).toBe(true);
            expect(formatSummary('pull', all).join('\n')).toMatch(/WARN .*1 object\(s\) under live-check\/ were downloaded/);

            const second = mkdtempSync(path.join(os.tmpdir(), 'restore-'));
            try {
                const skipped = await pullAssets(config(), second, { skipLiveCheck: true });
                expect(skipped).toMatchObject({ copied: 1, skippedLiveCheck: 1 });
                expect(existsSync(path.join(second, 'live-check'))).toBe(false);
                expect(formatSummary('pull', skipped).join('\n')).toMatch(/skipped on request/);
            } finally {
                rmSync(second, { recursive: true, force: true });
            }
        });

        it('a leftover temporary file of an interrupted pull is not counted as an asset', async () => {
            mkdirSync(path.join(restore, 'source/6f'), { recursive: true });
            writeFileSync(path.join(restore, 'source/6f/.photo.png.pull-123e4567-e89b-12d3-a456-426614174000.tmp'), 'partial');
            writeFileSync(path.join(restore, 'source/6f/real.png'), 'x');
            expect((await listLocalFiles(restore)).map(f => f.key)).toEqual(['source/6f/real.png']);
        });
    });

    describe('manifest', () => {
        let outDir: string;
        beforeEach(() => {
            outDir = mkdtempSync(path.join(os.tmpdir(), 'manifest-'));
        });
        afterEach(() => {
            rmSync(outDir, { recursive: true, force: true });
        });

        it('records every file with its SHA-256, refuses to overwrite and keeps the file private', async () => {
            const file = path.join(outDir, 'manifest.jsonl');
            const written = await writeManifest(root, file);
            expect(written.files).toBe(4);
            expect(written.manifestSha256).toMatch(/^[0-9a-f]{64}$/);
            expect(statSync(file).mode & 0o777).toBe(0o600);
            await expect(writeManifest(root, file)).rejects.toMatchObject({ code: 'EEXIST' });
        });

        it('finds changed, missing and extra files, and treats extras as expected unless strict', async () => {
            const file = path.join(outDir, 'manifest.jsonl');
            await writeManifest(root, file);
            expect(await checkManifest(root, file)).toMatchObject({ ok: 4, missing: 0, changed: 0, extra: 0 });

            writeFileSync(path.join(root, 'source/6f/photo.png'), Buffer.alloc(3000, 77)); // same size, other bytes
            rmSync(path.join(root, 'preview/0d/photo__preview.png'));
            write('source/ff/new-upload.png', 'new');
            const result = await checkManifest(root, file);
            expect(result).toMatchObject({ ok: 2, missing: 1, changed: 1, extra: 1 });
        });

        it('command line: works without any S3 settings, exits 1 on changed files, and strict fails on extras', async () => {
            const file = path.join(outDir, 'manifest.jsonl');
            const lines: string[] = [];
            expect(await main(['manifest', '--local-dir', root, '--out', file], {}, l => lines.push(l))).toBe(0);
            expect(lines.join('\n')).toMatch(/Files: 4/);
            expect(await main(['check-manifest', '--local-dir', root, '--manifest', file], {}, () => undefined)).toBe(0);

            write('source/ff/new-upload.png', 'new');
            expect(await main(['check-manifest', '--local-dir', root, '--manifest', file], {}, () => undefined)).toBe(0);
            expect(await main(['check-manifest', '--local-dir', root, '--manifest', file, '--strict'], {}, () => undefined)).toBe(1);

            writeFileSync(path.join(root, 'source/6f/photo.png'), 'changed');
            expect(await main(['check-manifest', '--local-dir', root, '--manifest', file], {}, () => undefined)).toBe(1);
            // Refuses to overwrite an existing manifest.
            expect(await main(['manifest', '--local-dir', root, '--out', file], {}, () => undefined)).toBe(1);
        });

        it('a restore into a clean folder is checked against the original manifest', async () => {
            const file = path.join(outDir, 'manifest.jsonl');
            await writeManifest(root, file);
            await copyAssets(config(), root);
            const restore = mkdtempSync(path.join(os.tmpdir(), 'restore-'));
            try {
                await pullAssets(config(), restore);
                expect(await checkManifest(restore, file)).toMatchObject({ ok: 4, missing: 0, changed: 0, extra: 0 });
            } finally {
                rmSync(restore, { recursive: true, force: true });
            }
        });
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
