import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createAssetServerOptions, getMissingAssetStorageEnv } from '../asset-storage.config';

const goodEnv = {
    ASSET_URL_PREFIX: 'https://core.saa9vi.com/assets/',
    S3_BUCKET: 'saa9vi-prod-assets',
    S3_REGION: 'ap-mumbai-1',
    S3_ACCESS_KEY_ID: 'access-key-value',
    S3_SECRET_ACCESS_KEY: 'secret-key-value',
    S3_ENDPOINT: 'https://objectstorage.example.test',
    S3_FORCE_PATH_STYLE: 'true',
};

describe('S3 settings checks', () => {
    it('are skipped in development', () => {
        expect(getMissingAssetStorageEnv({}, true)).toEqual([]);
    });

    it('accept a complete production configuration', () => {
        expect(getMissingAssetStorageEnv(goodEnv, false)).toEqual([]);
    });

    it('accept AWS style settings without an endpoint or path style', () => {
        const { S3_ENDPOINT: _endpoint, S3_FORCE_PATH_STYLE: _style, ...aws } = goodEnv;
        expect(getMissingAssetStorageEnv(aws, false)).toEqual([]);
    });

    it.each(['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const)('require %s, also when blank', name => {
        expect(getMissingAssetStorageEnv({ ...goodEnv, [name]: undefined }, false)).toEqual([name]);
        expect(getMissingAssetStorageEnv({ ...goodEnv, [name]: '   ' }, false)).toEqual([name]);
    });

    it('reject a bucket written as a path or URL', () => {
        for (const bucket of ['my bucket', 'bucket/prefix', 'https://objectstorage.example.test/bucket']) {
            expect(getMissingAssetStorageEnv({ ...goodEnv, S3_BUCKET: bucket }, false)[0]).toMatch(/^S3_BUCKET \(/);
        }
    });

    it('require an https origin as endpoint', () => {
        for (const endpoint of ['http://objectstorage.example.test', 'objectstorage.example.test', 'https://objectstorage.example.test/bucket', 'https://user:pass@objectstorage.example.test', 'https://objectstorage.example.test/?x=1', 'ftp://objectstorage.example.test']) {
            const problems = getMissingAssetStorageEnv({ ...goodEnv, S3_ENDPOINT: endpoint }, false);
            expect(problems).toHaveLength(1);
            expect(problems[0]).toMatch(/^S3_ENDPOINT \(/);
        }
        expect(getMissingAssetStorageEnv({ ...goodEnv, S3_ENDPOINT: 'https://objectstorage.example.test:8443/' }, false)).toEqual([]);
    });

    it('require the path-style switch to be true or false when set', () => {
        expect(getMissingAssetStorageEnv({ ...goodEnv, S3_FORCE_PATH_STYLE: 'yes' }, false)).toEqual(['S3_FORCE_PATH_STYLE (must be true or false)']);
        expect(getMissingAssetStorageEnv({ ...goodEnv, S3_FORCE_PATH_STYLE: 'FALSE' }, false)).toEqual([]);
    });

    it('name variables only and never print a value', () => {
        const problems = getMissingAssetStorageEnv(
            { ...goodEnv, S3_BUCKET: 'bad/bucket', S3_ENDPOINT: 'http://leaky.example.test/secret-path', S3_FORCE_PATH_STYLE: 'maybe' },
            false,
        ).join(' ');
        for (const value of [goodEnv.S3_ACCESS_KEY_ID, goodEnv.S3_SECRET_ACCESS_KEY, 'bad/bucket', 'leaky.example.test', 'secret-path', 'maybe']) {
            expect(problems).not.toContain(value);
        }
    });
});

describe('createAssetServerOptions', () => {
    const srcDir = path.resolve(__dirname, '../..');

    it('uses local disk in development, ignoring S3 settings', () => {
        const options = createAssetServerOptions(goodEnv, true);
        expect(options.storageStrategyFactory).toBeUndefined();
        expect(options.assetUrlPrefix).toBeUndefined();
        expect(options.route).toBe('assets');
    });

    it('keeps the upload directory the server always used (it also holds the disposable resize cache)', () => {
        for (const isDev of [true, false]) {
            expect(createAssetServerOptions(goodEnv, isDev).assetUploadDir).toBe(path.join(srcDir, '../static/assets'));
        }
    });

    it('selects the S3 strategy in production and keeps the asset URL prefix as configured', () => {
        const options = createAssetServerOptions(goodEnv, false);
        expect(options.assetUrlPrefix).toBe('https://core.saa9vi.com/assets/');
        expect(typeof options.storageStrategyFactory).toBe('function');
        const strategy = (options.storageStrategyFactory as (o: unknown) => unknown)(options) as {
            s3Config: { bucket: string; credentials: { accessKeyId: string }; nativeS3Configuration: Record<string, unknown> };
        };
        expect(strategy.s3Config.bucket).toBe('saa9vi-prod-assets');
        expect(strategy.s3Config.credentials.accessKeyId).toBe('access-key-value');
        expect(strategy.s3Config.nativeS3Configuration).toEqual({
            region: 'ap-mumbai-1',
            endpoint: 'https://objectstorage.example.test',
            forcePathStyle: true,
        });
    });

    it('trims values, leaves the endpoint out when unset and defaults to virtual-host style', () => {
        const options = createAssetServerOptions(
            { ...goodEnv, S3_BUCKET: ' b ', S3_REGION: ' r ', S3_ENDPOINT: undefined, S3_FORCE_PATH_STYLE: undefined },
            false,
        );
        const strategy = (options.storageStrategyFactory as (o: unknown) => unknown)(options) as {
            s3Config: { bucket: string; nativeS3Configuration: Record<string, unknown> };
        };
        expect(strategy.s3Config.bucket).toBe('b');
        expect(strategy.s3Config.nativeS3Configuration).toEqual({ region: 'r', forcePathStyle: false });
    });

    it('never returns a local-disk configuration outside development: incomplete settings throw, naming variables only', () => {
        expect(() => createAssetServerOptions({ ...goodEnv, S3_BUCKET: undefined }, false)).toThrow(/S3_BUCKET/);
        try {
            createAssetServerOptions({ ...goodEnv, S3_ACCESS_KEY_ID: undefined, S3_SECRET_ACCESS_KEY: 'top-secret-value-1' , S3_ENDPOINT: 'http://insecure.example.test' }, false);
            throw new Error('expected a throw');
        } catch (error) {
            expect((error as Error).message).not.toContain('top-secret-value-1');
            expect((error as Error).message).not.toContain('insecure.example.test');
        }
    });
});
