import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';

import { configureS3AssetStorage } from '@vendure/asset-server-plugin';
import { Logger } from '@vendure/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeS3Server } from './fake-s3-server';

/**
 * Vendure's S3 strategy, with the same option shape `createAssetServerOptions` builds, against an in-process
 * S3-compatible server. This proves our configuration and the installed SDK versions work together end to end
 * (write, read, existence, delete, multipart, legacy keys, failure modes). It does not prove that OCI behaves
 * the same way: that is the live check of Task 11.3 PR B.
 */
const BUCKET = 'saa9vi-test-assets';
const ACCESS_KEY = 'AKIATESTKEY';
const SECRET = 'test-secret-value';

const isBucketRequest = (r: { path: string }) => r.path.replace(/\/$/, '') === `/${BUCKET}`;

async function strategyFor(server: FakeS3Server, overrides: { accessKeyId?: string } = {}) {
    const factory = configureS3AssetStorage({
        bucket: BUCKET,
        credentials: { accessKeyId: overrides.accessKeyId ?? ACCESS_KEY, secretAccessKey: SECRET },
        nativeS3Configuration: { region: 'ap-mumbai-1', endpoint: server.endpoint, forcePathStyle: true },
    });
    const strategy = factory({ route: 'assets', assetUploadDir: '/unused', assetUrlPrefix: 'https://core.saa9vi.com/assets/' });
    await strategy.init?.();
    return strategy;
}

describe('Vendure S3 strategy against an S3-compatible server', () => {
    let server: FakeS3Server;
    let errors: string[];

    beforeEach(async () => {
        server = new FakeS3Server({ bucket: BUCKET, accessKeyId: ACCESS_KEY });
        await server.start();
        errors = [];
        vi.spyOn(Logger, 'error').mockImplementation((message: string) => {
            errors.push(message);
        });
    });
    afterEach(async () => {
        vi.restoreAllMocks();
        await server.stop();
    });

    it('starts with an existing bucket: it only inspects it and never tries to create one', async () => {
        await strategyFor(server);
        expect(server.count('HEAD', isBucketRequest)).toBe(1);
        expect(server.count('PUT', isBucketRequest)).toBe(0);
        expect(errors).toEqual([]);
    });

    it('writes, reads, finds and deletes a file, keeping the content type', async () => {
        const strategy = await strategyFor(server);
        const bytes = randomBytes(2048);
        const key = await strategy.writeFileFromBuffer('source/ab/photo.png', bytes);
        expect(key).toBe('source/ab/photo.png');
        expect(server.objects.get('source/ab/photo.png')?.contentType).toBe('image/png');
        expect(await strategy.fileExists('source/ab/photo.png')).toBe(true);
        expect((await strategy.readFileToBuffer('source/ab/photo.png')).equals(bytes)).toBe(true);
        await strategy.deleteFile('source/ab/photo.png');
        expect(server.objects.has('source/ab/photo.png')).toBe(false);
        expect(await strategy.fileExists('source/ab/photo.png')).toBe(false);
    });

    it('uploads a large stream in several parts and returns identical bytes', async () => {
        const strategy = await strategyFor(server);
        const bytes = randomBytes(12 * 1024 * 1024);
        await strategy.writeFileFromStream('source/cd/big.pdf', Readable.from([bytes.subarray(0, 6_000_000), bytes.subarray(6_000_000)]));
        const posts = server.requests.filter(r => r.method === 'POST').map(r => r.query);
        expect(posts.some(q => q.includes('uploads'))).toBe(true);
        expect(posts.some(q => q.includes('uploadId'))).toBe(true);
        expect(server.requests.filter(r => r.method === 'PUT' && r.query.includes('partNumber')).length).toBeGreaterThanOrEqual(2);
        const stored = server.objects.get('source/cd/big.pdf')!;
        expect(stored.contentType).toBe('application/pdf');
        expect(createHash('sha256').update(stored.body).digest('hex')).toBe(createHash('sha256').update(bytes).digest('hex'));
        expect((await strategy.readFileToBuffer('source/cd/big.pdf')).length).toBe(bytes.length);
    });

    it('still finds a file stored under a Windows-style key (legacy identifiers)', async () => {
        const strategy = await strategyFor(server);
        const bytes = Buffer.from('legacy file');
        server.objects.set('source\\ef\\old.png', { body: bytes, contentType: 'image/png' });
        expect(await strategy.fileExists('source/ef/old.png')).toBe(true);
        expect((await strategy.readFileToBuffer('source/ef/old.png')).equals(bytes)).toBe(true);
        await strategy.deleteFile('source/ef/old.png');
        expect(server.objects.size).toBe(0);
    });

    it('with a credential that may not inspect the bucket, startup logs an error and tries to create it (Vendure 3.9.0), then carries on', async () => {
        await server.stop();
        server = new FakeS3Server({ bucket: BUCKET, accessKeyId: ACCESS_KEY, headBucketStatus: 403 });
        await server.start();
        const strategy = await strategyFor(server);
        // Vendure 3.9.0 answers a failed HeadBucket with CreateBucket (denied here), and only logs when that fails too.
        expect(server.count('PUT', isBucketRequest)).toBe(1);
        expect(errors.join('\n')).toMatch(/bucket/i);
        // Uploads use their own permission, so a failed inspection does not by itself stop them: the startup error
        // line is the operator's only signal that the bucket name or the credential is wrong.
        await strategy.writeFileFromBuffer('source/ab/a.png', Buffer.from('x'));
        expect(server.objects.has('source/ab/a.png')).toBe(true);
    });

    it('with the wrong access key every write fails and nothing is stored', async () => {
        const strategy = await strategyFor(server, { accessKeyId: 'AKIAWRONGKEY' });
        await expect(strategy.writeFileFromBuffer('source/ab/a.png', Buffer.from('x'))).rejects.toThrow();
        expect(server.objects.size).toBe(0);
    });

    it('a missing bucket makes writes fail', async () => {
        await server.stop();
        server = new FakeS3Server({ bucket: 'some-other-bucket', accessKeyId: ACCESS_KEY });
        await server.start();
        const strategy = await strategyFor(server);
        await expect(strategy.writeFileFromBuffer('source/ab/a.png', Buffer.from('x'))).rejects.toThrow();
        expect(server.objects.size).toBe(0);
    });
});

describe('what the installed AWS SDK sends', () => {
    let server: FakeS3Server;
    beforeAll(async () => {
        server = new FakeS3Server({ bucket: BUCKET, accessKeyId: ACCESS_KEY });
        await server.start();
    });
    afterAll(async () => {
        await server.stop();
    });

    it('records the checksum behaviour of the installed SDK for the live compatibility check', async () => {
        const strategy = await strategyFor(server);
        await strategy.writeFileFromBuffer('source/ab/probe.png', Buffer.from('probe'));
        const put = server.requests.find(r => r.method === 'PUT' && r.path.endsWith('probe.png'))!;
        const checksumHeaders = Object.keys(put.headers).filter(name => name.startsWith('x-amz-checksum-') || name === 'x-amz-sdk-checksum-algorithm' || name === 'x-amz-trailer');
        // Informational: a provider that rejects these needs requestChecksumCalculation WHEN_REQUIRED. The live
        // script reports what OCI does; this test only keeps the observation visible if the SDK changes.
        console.info(`SDK upload checksum headers: ${checksumHeaders.join(', ') || 'none'}; content-encoding: ${String(put.headers['content-encoding'] ?? 'none')}`);
        expect(put.headers.authorization).toContain(`Credential=${ACCESS_KEY}/`);
    });
});
