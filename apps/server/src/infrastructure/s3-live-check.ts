import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';

import {
    DeleteObjectCommand,
    GetObjectCommand,
    HeadBucketCommand,
    HeadObjectCommand,
    ListMultipartUploadsCommand,
    PutObjectCommand,
    S3Client,
    S3ClientConfig,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { parse as parseEnvFile } from 'dotenv';

import { EnvVars, getMissingAssetStorageEnv } from './asset-storage.config';

/**
 * Live compatibility check for an S3-compatible bucket (AI-GUIDE Task 11.3 PR B, DEC-096). The owner runs it
 * against the OCI TEST bucket before the production cutover:
 *
 *     S3_LIVE_CHECK_CONFIRM_BUCKET=<the test bucket name> \
 *       npm run s3:live-check -w server -- --env-file /path/to/s3-test.env
 *
 * It exercises the same SDK calls Vendure's S3 strategy makes (HeadBucket at startup, PutObject, lib-storage
 * multipart, HeadObject, GetObject, DeleteObject) with the same settings the server reads (`S3_*`), and prints
 * PASS/FAIL lines only. It never prints a credential, an endpoint, a bucket name or an SDK error message.
 *
 * Safety: it refuses to run unless `S3_LIVE_CHECK_CONFIRM_BUCKET` equals `S3_BUCKET`, it only ever writes or
 * deletes objects under its own `live-check/<run id>/` prefix, and it never lists objects. It does not read
 * the server's `.env` unless that file is named with `--env-file`.
 */
export type CheckStatus = 'PASS' | 'FAIL' | 'WARN' | 'SKIP' | 'INFO';

export interface CheckResult {
    name: string;
    status: CheckStatus;
    detail?: string;
    /** A required check that does not PASS makes the whole run fail; others only warn. */
    required: boolean;
}

export interface LiveCheckConfig {
    bucket: string;
    region: string;
    endpoint?: string;
    forcePathStyle: boolean;
    accessKeyId: string;
    secretAccessKey: string;
}

export interface LiveCheckOptions {
    /** Fixed run id (tests); random by default. */
    runId?: string;
    /** Called as each result is produced, so output appears while the run is in progress. */
    onResult?: (result: CheckResult) => void;
    /** Replaceable for tests. */
    fetchImpl?: typeof fetch;
    /** Size of the multipart test object. Must exceed one 5 MiB part. */
    multipartBytes?: number;
}

const MIB = 1024 * 1024;
const SAFE_TOKEN = /^[A-Za-z0-9_.-]{1,64}$/;

/** Only the error class, HTTP status and S3 error code: never the message, which can carry hosts or names. */
export function describeError(error: unknown): string {
    const e = (error ?? {}) as { name?: unknown; Code?: unknown; code?: unknown; $metadata?: { httpStatusCode?: unknown } };
    const parts: string[] = [];
    for (const value of [e.name, e.Code ?? e.code]) {
        if (typeof value === 'string' && SAFE_TOKEN.test(value) && !parts.includes(value)) {
            parts.push(value);
        }
    }
    const status = e.$metadata?.httpStatusCode;
    if (typeof status === 'number') {
        parts.push(`HTTP ${status}`);
    }
    return parts.length ? parts.join(', ') : 'unknown error';
}

function statusOf(error: unknown): number | undefined {
    const status = (error as { $metadata?: { httpStatusCode?: unknown } })?.$metadata?.httpStatusCode;
    return typeof status === 'number' ? status : undefined;
}

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

async function streamToBuffer(body: unknown): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<Buffer | Uint8Array | string>) {
        chunks.push(Buffer.from(chunk as Uint8Array));
    }
    return Buffer.concat(chunks);
}

function makeClient(config: LiveCheckConfig, extra: Partial<S3ClientConfig> = {}, secret = config.secretAccessKey): S3Client {
    return new S3Client({
        region: config.region,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
        forcePathStyle: config.forcePathStyle,
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: secret },
        ...extra,
    });
}

interface SeenRequest {
    command: string;
    url: string;
    status: number;
}

/**
 * Remembers the URL and HTTP status of every request the SDK completes, so the privacy checks can ask for the very
 * same URL without a signature instead of building a URL of their own (which could address something else).
 */
function recordRequests(client: S3Client, seen: SeenRequest[]): void {
    client.middlewareStack.add(
        (next, context) => async args => {
            const result = await next(args);
            const request = args.request as { protocol?: string; hostname?: string; port?: number; path?: string };
            const status = (result.response as { statusCode?: number } | undefined)?.statusCode;
            if (request?.hostname && request.path && typeof status === 'number') {
                const port = request.port ? `:${request.port}` : '';
                seen.push({ command: String(context.commandName), url: `${request.protocol ?? 'https:'}//${request.hostname}${port}${request.path}`, status });
            }
            return result;
        },
        { step: 'finalizeRequest', name: 'liveCheckRecordRequest', priority: 'low' },
    );
}

export async function runLiveChecks(config: LiveCheckConfig, options: LiveCheckOptions = {}): Promise<CheckResult[]> {
    const results: CheckResult[] = [];
    const doFetch = options.fetchImpl ?? fetch;
    const prefix = `live-check/${options.runId ?? `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`}/`;
    const created = new Set<string>();

    const record = (name: string, status: CheckStatus, required: boolean, detail?: string) => {
        const result: CheckResult = { name, status, required, ...(detail ? { detail } : {}) };
        results.push(result);
        options.onResult?.(result);
    };
    /** Runs one check: a thrown error is a FAIL (or a WARN when the check is not required). */
    const check = async (name: string, required: boolean, body: () => Promise<string | void>): Promise<boolean> => {
        try {
            const detail = await body();
            record(name, 'PASS', required, detail || undefined);
            return true;
        } catch (error) {
            const detail = error instanceof CheckFailure ? error.message : describeError(error);
            record(name, required ? 'FAIL' : 'WARN', required, detail);
            return false;
        }
    };

    const seen: SeenRequest[] = [];
    const defaultClient = makeClient(config);
    const relaxedClient = makeClient(config, { requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' });
    recordRequests(defaultClient, seen);
    recordRequests(relaxedClient, seen);
    const bucket = config.bucket;

    try {
        // 1. What Vendure's strategy does at startup. If it fails Vendure tries CreateBucket and logs an error at every
        //    start, so a credential that cannot do this is not acceptable for production: the check is required.
        await check('Bucket reachable with this credential (HeadBucket, the startup probe)', true, async () => {
            await defaultClient.send(new HeadBucketCommand({ Bucket: bucket }));
            return undefined;
        });

        // 2. The two checksum modes. The server uses the SDK default; a provider that rejects it needs the other.
        const smallBody = randomBytes(2048);
        const probe = async (client: S3Client, suffix: string) => {
            const key = `${prefix}checksum-${suffix}.bin`;
            created.add(key);
            await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: smallBody, ContentType: 'application/octet-stream' }));
        };
        const defaultOk = await check('Write a file with the SDK default checksum settings (what the server uses)', true, () =>
            probe(defaultClient, 'default').then(() => undefined),
        );
        const relaxedOk = await check('Write a file with checksums only when required', false, () => probe(relaxedClient, 'relaxed').then(() => undefined));
        if (!defaultOk && relaxedOk) {
            record(
                'Checksum finding',
                'INFO',
                false,
                'the provider rejects the SDK default; the server needs requestChecksumCalculation WHEN_REQUIRED (a small follow-up change; report this result)',
            );
        }
        const client = defaultOk ? defaultClient : relaxedOk ? relaxedClient : undefined;
        if (!client) {
            record('Remaining storage checks', 'SKIP', false, 'no write mode worked');
        } else {
            if (!defaultOk) {
                record('Remaining checks use', 'INFO', false, 'checksums only when required');
            }

            // 3. Round trip with the key shapes Vendure produces, including characters that trip request signing.
            const roundTrip = async (key: string, body: Buffer, metadata: Record<string, string>) => {
                created.add(key);
                await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: 'image/png', Metadata: metadata }));
                const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
                if (head.ContentLength !== body.length) throw new CheckFailure('stored size differs');
                if (head.ContentType !== 'image/png') throw new CheckFailure('content type was not kept');
                for (const [name, value] of Object.entries(metadata)) {
                    if (head.Metadata?.[name] !== value) throw new CheckFailure('object metadata was not kept');
                }
                const got = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
                if (sha256(await streamToBuffer(got.Body)) !== sha256(body)) throw new CheckFailure('downloaded bytes differ from the upload');
            };
            await check('Write, inspect and read back a file (content type, size, metadata, bytes)', true, () =>
                roundTrip(`${prefix}source/6f/plain.png`, randomBytes(4096), { origin: 'live-check' }).then(() => undefined),
            );
            await check('Keys with spaces, brackets, a plus sign and non-ASCII letters sign and round-trip correctly', true, () =>
                roundTrip(`${prefix}source/6f/My Photo (1)+é.png`, randomBytes(1024), {}).then(() => undefined),
            );

            // 4. Absence must read as absence: Vendure checks existence by HeadObject and falls back to a legacy key.
            await check('A missing file reads as missing (GetObject and HeadObject)', true, async () => {
                const missing = `${prefix}source/00/does-not-exist.png`;
                for (const send of [
                    () => client.send(new GetObjectCommand({ Bucket: bucket, Key: missing })),
                    () => client.send(new HeadObjectCommand({ Bucket: bucket, Key: missing })),
                ]) {
                    try {
                        await send();
                    } catch (error) {
                        if (statusOf(error) === 404) continue;
                        throw new CheckFailure(`expected HTTP 404, got ${describeError(error)}`);
                    }
                    throw new CheckFailure('a missing file was reported as present');
                }
            });

            // 5. Vendure always also deletes the Windows-style legacy key; both must succeed when nothing is there.
            await check('Deleting a file that does not exist succeeds, including a backslash-form key', true, async () => {
                await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: `${prefix}source/00/never-written.png` }));
                await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: `${prefix}source\\00\\never-written.png` }));
            });

            // 6. Large files go through lib-storage multipart uploads.
            const multipartBytes = options.multipartBytes ?? 12 * MIB;
            const multipartKey = `${prefix}source/6f/large.bin`;
            await check(`Multipart upload of ${Math.round(multipartBytes / MIB)} MiB streams and stores the exact bytes`, true, async () => {
                created.add(multipartKey);
                const hash = createHash('sha256');
                const chunks: Buffer[] = [];
                for (let sent = 0; sent < multipartBytes; sent += MIB) {
                    chunks.push(randomBytes(Math.min(MIB, multipartBytes - sent)));
                }
                chunks.forEach(chunk => hash.update(chunk));
                const upload = new Upload({
                    client,
                    params: { Bucket: bucket, Key: multipartKey, Body: Readable.from(chunks), ContentType: 'application/octet-stream' },
                    partSize: 5 * MIB,
                    queueSize: 2,
                });
                await upload.done();
                const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: multipartKey }));
                if (head.ContentLength !== multipartBytes) throw new CheckFailure('stored size differs');
                const got = await client.send(new GetObjectCommand({ Bucket: bucket, Key: multipartKey }));
                if (sha256(await streamToBuffer(got.Body)) !== hash.digest('hex')) throw new CheckFailure('downloaded bytes differ from the upload');
            });

            // 7. An aborted multipart upload must not leave parts behind (they are billed until a lifecycle rule removes them).
            await check('An aborted multipart upload leaves no incomplete upload behind', false, async () => {
                const abortKey = `${prefix}source/6f/aborted.bin`;
                const chunks = Array.from({ length: 12 }, () => randomBytes(MIB));
                const upload = new Upload({
                    client,
                    params: { Bucket: bucket, Key: abortKey, Body: Readable.from(chunks) },
                    partSize: 5 * MIB,
                    queueSize: 1,
                    leavePartsOnError: false,
                });
                upload.on('httpUploadProgress', () => void upload.abort());
                await upload.done().catch(() => undefined);
                // lib-storage rejects done() at once and sends the abort request in the background, so give it a moment.
                let remaining = Number.POSITIVE_INFINITY;
                for (let attempt = 0; attempt < 20 && remaining > 0; attempt += 1) {
                    if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 500));
                    try {
                        const listing = await client.send(new ListMultipartUploadsCommand({ Bucket: bucket, Prefix: prefix }));
                        remaining = (listing.Uploads ?? []).length;
                    } catch (error) {
                        throw new CheckFailure(`could not list incomplete uploads (${describeError(error)}); confirm a lifecycle rule aborts them`);
                    }
                }
                if (remaining > 0) {
                    throw new CheckFailure('an incomplete upload remained after 10 seconds; add a lifecycle rule that aborts incomplete multipart uploads');
                }
            });
        }

        // 8. The credential and the bucket name are really enforced.
        await check('A wrong secret is refused', true, async () => {
            const wrong = makeClient(config, {}, `${randomUUID()}${randomUUID()}`);
            try {
                await wrong.send(new HeadBucketCommand({ Bucket: bucket }));
            } catch (error) {
                const status = statusOf(error);
                if (status === 401 || status === 403) return `refused (${describeError(error)})`;
                throw new CheckFailure(`expected HTTP 401 or 403, got ${describeError(error)}`);
            } finally {
                wrong.destroy();
            }
            throw new CheckFailure('a request signed with a wrong secret was accepted');
        });
        await check('A bucket that does not exist is reported as an error, not created', false, async () => {
            try {
                await defaultClient.send(new HeadBucketCommand({ Bucket: `${bucket}-absent-${randomUUID().slice(0, 8)}`.slice(0, 63) }));
            } catch (error) {
                return `reported (${describeError(error)})`;
            }
            throw new CheckFailure('a bucket that should not exist was reported as present');
        });

        // 9. The bucket is private: nobody can read it without the credential. The unsigned request goes to the exact URL
        //    the SDK just used for a signed request that succeeded (HTTP 200), so it cannot be addressing something else.
        //    - HTTP 200-299: the file or bucket is public: FAIL.
        //    - HTTP 401 or 403: an authorization denial: PASS.
        //    - HTTP 404: the same URL that answered the signed request now says "not found". That is how some providers hide
        //      private objects, so it passes, but it cannot be told apart from "this endpoint never serves anonymous
        //      requests", so an INFO line asks for the one-time calibration (a briefly public TEST bucket must FAIL).
        //    - anything else (redirect, server error), or no successful signed request to compare with: FAIL, inconclusive.
        let answeredWithNotFound = false;
        const unsignedGet = async (control: SeenRequest | undefined, what: string): Promise<string> => {
            if (!control) throw new CheckFailure('inconclusive: no successful signed request to the same URL to compare with');
            let status: number;
            try {
                status = (await doFetch(control.url, { method: 'GET', redirect: 'manual' })).status;
            } catch {
                throw new CheckFailure('the unsigned request could not be made (network or certificate problem)');
            }
            if (status >= 200 && status < 300) throw new CheckFailure(`an unsigned request returned ${what} (HTTP ${status}); the bucket or object is public`);
            if (status === 401 || status === 403) return `refused (HTTP ${status})`;
            if (status === 404) {
                answeredWithNotFound = true;
                return `not served (HTTP 404, not an authorization denial; the same URL answered the signed request with HTTP ${control.status})`;
            }
            throw new CheckFailure(`inconclusive (HTTP ${status}): not an authorization denial or a "not found"; check the endpoint and addressing style, and report this response`);
        };
        await check('The bucket is private: an unsigned request for a file is refused', true, async () =>
            unsignedGet(
                seen.find(r => r.command === 'GetObjectCommand' && r.status === 200 && /\/plain\.png$/.test(r.url)),
                'the file',
            ),
        );
        await check('The bucket is private: an unsigned request for the bucket contents is refused', true, async () =>
            unsignedGet(
                seen.find(r => r.command === 'HeadBucketCommand' && r.status === 200),
                'the bucket contents',
            ),
        );
        if (answeredWithNotFound) {
            record(
                'Privacy calibration needed',
                'INFO',
                false,
                'this provider answers unsigned requests with 404, which also happens when anonymous requests are never served. Once, on the TEST bucket only: make it publicly readable, rerun (the two privacy lines must FAIL with "public"), make it private again and rerun (PASS). Also record Visibility = Private for the production bucket from the console. See docs/ops/ASSET-STORAGE.md, section 2',
            );
        }
    } finally {
        // 10. Remove everything this run created, and confirm it is gone. Only keys under this run's prefix.
        await check('Cleanup: every test file written by this run is deleted', true, async () => {
            let left = 0;
            for (const key of created) {
                const cleaner = defaultClient;
                try {
                    await cleaner.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
                    await cleaner.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
                    left += 1;
                } catch (error) {
                    if (statusOf(error) !== 404) left += 1;
                }
            }
            if (left > 0) throw new CheckFailure(`${left} test file(s) may remain under the live-check/ prefix; remove them in the console`);
            return `${created.size} test file(s) removed`;
        });
        defaultClient.destroy();
        relaxedClient.destroy();
    }

    record(
        'Not tested here',
        'INFO',
        false,
        'that this credential has no bucket-creation or policy rights, that Cloudflare caches /assets correctly, and bucket lifecycle rules: verify in OCI IAM and with the cutover checklist',
    );
    return results;
}

class CheckFailure extends Error {}

export function summarise(results: CheckResult[]): { passed: boolean; failed: number; warned: number } {
    const failed = results.filter(r => r.required && r.status !== 'PASS').length;
    const warned = results.filter(r => r.status === 'WARN').length;
    return { passed: failed === 0, failed, warned };
}

export function formatResult(result: CheckResult): string {
    return `${result.status.padEnd(4)}  ${result.name}${result.detail ? ` - ${result.detail}` : ''}`;
}

/** Builds the check configuration from `S3_*` variables, applying the same validation the server uses. */
export function configFromEnv(env: EnvVars): { config?: LiveCheckConfig; problems: string[] } {
    const problems = getMissingAssetStorageEnv(env, false);
    if (!env.S3_LIVE_CHECK_CONFIRM_BUCKET || env.S3_LIVE_CHECK_CONFIRM_BUCKET.trim() !== (env.S3_BUCKET ?? '').trim() || !env.S3_BUCKET?.trim()) {
        problems.push('S3_LIVE_CHECK_CONFIRM_BUCKET (must equal S3_BUCKET; it confirms this is the TEST bucket)');
    }
    if (problems.length > 0) {
        return { problems };
    }
    const endpoint = env.S3_ENDPOINT?.trim();
    return {
        problems,
        config: {
            bucket: env.S3_BUCKET!.trim(),
            region: env.S3_REGION!.trim(),
            ...(endpoint ? { endpoint } : {}),
            forcePathStyle: env.S3_FORCE_PATH_STYLE?.trim().toLowerCase() === 'true',
            accessKeyId: env.S3_ACCESS_KEY_ID!.trim(),
            secretAccessKey: env.S3_SECRET_ACCESS_KEY!.trim(),
        },
    };
}

export async function main(argv: string[], processEnv: EnvVars, write: (line: string) => void = line => console.log(line)): Promise<number> {
    const fileIndex = argv.indexOf('--env-file');
    let env: EnvVars = { ...processEnv };
    if (fileIndex >= 0) {
        const file = argv[fileIndex + 1];
        if (!file) {
            write('FAIL  --env-file needs a path');
            return 2;
        }
        try {
            env = { ...parseEnvFile(readFileSync(file)), ...processEnv };
        } catch {
            write('FAIL  the --env-file could not be read');
            return 2;
        }
    }

    const { config, problems } = configFromEnv(env);
    if (!config) {
        write(`FAIL  Not run. Missing or invalid settings: ${problems.join(', ')}`);
        write('Settings are read only from the environment or from a file named with --env-file <absolute path>; the server .env is not read unless you name it.');
        return 2;
    }

    write('S3 live compatibility check');
    write(`Addressing: ${config.forcePathStyle ? 'path-style' : 'virtual-hosted'}; endpoint: ${config.endpoint ? 'custom (https)' : 'AWS default'}`);
    const results = await runLiveChecks(config, { onResult: result => write(formatResult(result)) });
    const summary = summarise(results);
    write(
        summary.passed
            ? `RESULT: PASS (${summary.warned} warning(s)). Safe to paste this output in chat; it contains no secrets.`
            : `RESULT: FAIL (${summary.failed} required check(s) did not pass, ${summary.warned} warning(s)). Safe to paste this output in chat; it contains no secrets.`,
    );
    return summary.passed ? 0 : 1;
}

if (require.main === module) {
    main(process.argv.slice(2), process.env).then(
        code => process.exit(code),
        () => {
            console.log('FAIL  The check stopped on an unexpected error.');
            process.exit(1);
        },
    );
}
