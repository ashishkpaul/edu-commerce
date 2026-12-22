import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    CheckResult,
    configFromEnv,
    describeError,
    formatResult,
    LiveCheckConfig,
    main,
    runLiveChecks,
    summarise,
} from '../s3-live-check';

import { FakeS3Server, FakeS3Options } from './fake-s3-server';

const BUCKET = 'saa9vi-live-test';
const ACCESS_KEY = 'AKIALIVECHECK';
const SECRET = 'live-check-secret-value-0123456789';

describe('S3 live compatibility check (run against an in-process S3-compatible server)', () => {
    let server: FakeS3Server;

    const start = async (options: Partial<FakeS3Options> = {}) => {
        server = new FakeS3Server({ bucket: BUCKET, accessKeyId: ACCESS_KEY, secretAccessKey: SECRET, ...options });
        await server.start();
    };
    const configFor = (overrides: Partial<LiveCheckConfig> = {}): LiveCheckConfig => ({
        bucket: BUCKET,
        region: 'ap-mumbai-1',
        endpoint: server.endpoint,
        forcePathStyle: true,
        accessKeyId: ACCESS_KEY,
        secretAccessKey: SECRET,
        ...overrides,
    });
    const run = async (overrides: Partial<LiveCheckConfig> = {}) => {
        const lines: string[] = [];
        const results = await runLiveChecks(configFor(overrides), { runId: 'test-run', onResult: r => lines.push(formatResult(r)) });
        return { results, lines };
    };
    const byName = (results: CheckResult[], fragment: string) => {
        const found = results.find(r => r.name.includes(fragment));
        expect(found, `check containing "${fragment}"`).toBeDefined();
        return found!;
    };

    afterEach(async () => {
        await server.stop();
    });

    describe('a compatible, private bucket', () => {
        beforeEach(() => start());

        it('passes every check and leaves the bucket empty', async () => {
            const { results } = await run();
            expect(results.filter(r => r.status === 'FAIL' || r.status === 'WARN')).toEqual([]);
            expect(summarise(results)).toEqual({ passed: true, failed: 0, warned: 0 });
            expect(byName(results, 'Multipart upload of 12 MiB').status).toBe('PASS');
            expect(byName(results, 'aborted multipart').status).toBe('PASS');
            expect(byName(results, 'Cleanup').detail).toMatch(/test file\(s\) removed/);
            expect([...server.objects.keys()]).toEqual([]);
        });

        it('only ever touches its own live-check/ prefix', async () => {
            await run();
            const objectRequests = server.requests.filter(r => r.path.replace(/^\/[^/]+\/?/, '') !== '' && r.headers.authorization);
            expect(objectRequests.length).toBeGreaterThan(10);
            for (const request of objectRequests) {
                const key = decodeURIComponent(request.path).replace(`/${BUCKET}/`, '');
                expect(key.startsWith('live-check/test-run/'), key).toBe(true);
            }
            // It never lists objects (only the incomplete-upload listing under its own prefix).
            const listings = server.requests.filter(r => r.method === 'GET' && r.query.includes('list-type'));
            expect(listings).toEqual([]);
        });

        it('keeps credentials, the bucket name and the endpoint out of its output', async () => {
            const { lines } = await run();
            const output = lines.join('\n');
            for (const secret of [SECRET, ACCESS_KEY, BUCKET, server.endpoint, '127.0.0.1']) {
                expect(output).not.toContain(secret);
            }
        });

        it('refuses a wrong secret, so the whole run fails (the fake verifies the SigV4 signature)', async () => {
            const { results } = await run({ secretAccessKey: 'a-different-secret' });
            expect(byName(results, 'SDK default checksum').status).toBe('FAIL');
            expect(byName(results, 'SDK default checksum').detail).toMatch(/SignatureDoesNotMatch|HTTP 403/);
            expect(summarise(results).passed).toBe(false);
        });
    });

    describe('a provider that rejects the SDK default checksum headers', () => {
        beforeEach(() => start({ rejectChecksumFeatures: true }));

        it('fails the required default-checksum check, finds the working mode and says what to change', async () => {
            const { results } = await run();
            expect(byName(results, 'SDK default checksum').status).toBe('FAIL');
            expect(byName(results, 'checksums only when required').status).toBe('PASS');
            expect(byName(results, 'Checksum finding').detail).toMatch(/WHEN_REQUIRED/);
            // The rest of the compatibility picture is still gathered with the working mode.
            expect(byName(results, 'Multipart upload').status).toBe('PASS');
            expect(byName(results, 'Write, inspect and read back').status).toBe('PASS');
            expect(summarise(results).passed).toBe(false);
            expect([...server.objects.keys()]).toEqual([]);
        });
    });

    describe('a bucket that was made public by mistake', () => {
        beforeEach(() => start({ allowAnonymousRead: true }));

        it('fails the privacy checks', async () => {
            const { results } = await run();
            expect(byName(results, 'unsigned request for a file').status).toBe('FAIL');
            expect(byName(results, 'unsigned request for a file').detail).toMatch(/public/);
            expect(summarise(results).passed).toBe(false);
        });
    });

    describe('a provider that answers unsigned requests with 404', () => {
        beforeEach(() => start({ unsignedStatus: 404 }));

        it('accepts the 404 only because the identical URL answered the signed request, and asks for the calibration', async () => {
            const { results } = await run();
            const file = byName(results, 'unsigned request for a file');
            expect(file.status).toBe('PASS');
            expect(file.detail).toMatch(/HTTP 404, not an authorization denial; the same URL answered the signed request with HTTP 200/);
            expect(byName(results, 'unsigned request for the bucket contents').status).toBe('PASS');
            const calibration = byName(results, 'Privacy calibration needed');
            expect(calibration.status).toBe('INFO');
            expect(calibration.detail).toMatch(/TEST bucket only/);
            expect(summarise(results).passed).toBe(true);
        });

        it('asks for exactly the URL the SDK used for its successful signed request', async () => {
            const fetched: string[] = [];
            const results = await runLiveChecks(configFor(), {
                runId: 'test-run',
                fetchImpl: ((url: string) => {
                    fetched.push(String(url));
                    return fetch(url);
                }) as typeof fetch,
            });
            expect(summarise(results).passed).toBe(true);
            expect(fetched[0]).toBe(`${server.endpoint}/${BUCKET}/live-check/test-run/source/6f/plain.png`);
            expect(fetched[1].replace(/\/$/, '')).toBe(`${server.endpoint}/${BUCKET}`);
        });
    });

    describe('a 404 with nothing to compare it with', () => {
        beforeEach(() => start({ unsignedStatus: 404, headBucketStatus: 403 }));

        it('is inconclusive for the bucket contents, because no signed request to that URL succeeded', async () => {
            const { results } = await run();
            expect(byName(results, 'unsigned request for a file').status).toBe('PASS');
            const bucketLevel = byName(results, 'unsigned request for the bucket contents');
            expect(bucketLevel.status).toBe('FAIL');
            expect(bucketLevel.detail).toMatch(/inconclusive: no successful signed request/);
            expect(summarise(results).passed).toBe(false);
        });
    });

    describe('a provider that redirects unsigned requests', () => {
        beforeEach(() => start({ unsignedStatus: 307 }));

        it('does not accept a redirect as proof of privacy', async () => {
            const { results } = await run();
            expect(byName(results, 'unsigned request for a file').status).toBe('FAIL');
            expect(byName(results, 'unsigned request for a file').detail).toMatch(/inconclusive \(HTTP 307\)/);
            expect(summarise(results).passed).toBe(false);
        });
    });

    describe('a credential that is refused', () => {
        beforeEach(() => start());

        it('fails the required checks and still cleans up without throwing', async () => {
            const { results } = await run({ accessKeyId: 'AKIAWRONGKEY' });
            expect(byName(results, 'SDK default checksum').status).toBe('FAIL');
            expect(byName(results, 'SDK default checksum').detail).toMatch(/InvalidAccessKeyId|HTTP 403/);
            expect(summarise(results).passed).toBe(false);
            expect(byName(results, 'Remaining storage checks').status).toBe('SKIP');
        });
    });

    describe('a credential that may not inspect the bucket', () => {
        beforeEach(() => start({ headBucketStatus: 403 }));

        it('fails the run: the startup probe must work for production', async () => {
            const { results } = await run();
            const probe = byName(results, 'HeadBucket');
            expect(probe.status).toBe('FAIL');
            expect(probe.required).toBe(true);
            expect(summarise(results).passed).toBe(false);
            // Everything else is still checked, so the report shows what else works with this credential.
            expect(byName(results, 'Multipart upload').status).toBe('PASS');
        });
    });
});

describe('settings and safeguards', () => {
    const base = {
        S3_BUCKET: 'saa9vi-live-test',
        S3_REGION: 'ap-mumbai-1',
        S3_ENDPOINT: 'https://example.invalid',
        S3_ACCESS_KEY_ID: 'AKIAEXAMPLE',
        S3_SECRET_ACCESS_KEY: 'example-secret',
    };

    it('refuses to run without the bucket confirmation', () => {
        const { config, problems } = configFromEnv(base);
        expect(config).toBeUndefined();
        expect(problems.join()).toMatch(/S3_LIVE_CHECK_CONFIRM_BUCKET/);
    });

    it('refuses when the confirmation names a different bucket', () => {
        const { config } = configFromEnv({ ...base, S3_LIVE_CHECK_CONFIRM_BUCKET: 'saa9vi-production' });
        expect(config).toBeUndefined();
    });

    it('accepts a matching confirmation and applies the same validation as the server', () => {
        expect(configFromEnv({ ...base, S3_LIVE_CHECK_CONFIRM_BUCKET: base.S3_BUCKET }).config).toMatchObject({ bucket: base.S3_BUCKET, forcePathStyle: false });
        const bad = configFromEnv({ ...base, S3_LIVE_CHECK_CONFIRM_BUCKET: base.S3_BUCKET, S3_ENDPOINT: 'http://insecure.invalid' });
        expect(bad.config).toBeUndefined();
        expect(bad.problems.join()).toMatch(/S3_ENDPOINT/);
    });

    it('main() exits with 2 and names variables only when it cannot run', async () => {
        const lines: string[] = [];
        const code = await main([], { ...base }, line => lines.push(line));
        expect(code).toBe(2);
        const output = lines.join('\n');
        expect(output).toMatch(/S3_LIVE_CHECK_CONFIRM_BUCKET/);
        expect(output).not.toContain(base.S3_SECRET_ACCESS_KEY);
        expect(output).not.toContain(base.S3_ACCESS_KEY_ID);
    });

    it('describeError keeps only the error class, code and status, never the message', () => {
        const error = Object.assign(new Error('secret-host.example failed for bucket private-name'), {
            name: 'AccessDenied',
            Code: 'AccessDenied',
            $metadata: { httpStatusCode: 403 },
        });
        expect(describeError(error)).toBe('AccessDenied, HTTP 403');
        expect(describeError(Object.assign(new Error('x'), { name: 'bad name with spaces/and/slashes' }))).toBe('unknown error');
        expect(describeError(undefined)).toBe('unknown error');
    });
});
