import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';

import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { parse as parseEnvFile } from 'dotenv';

import { EnvVars } from './asset-storage.config';
import { configFromEnv, describeError, LiveCheckConfig } from './s3-live-check';

/**
 * Copies and verifies the existing local assets (`apps/server/static/assets`) against the S3 bucket, keeping
 * every key exactly as it is on disk, so no stored asset identifier changes (AI-GUIDE Task 11.3 PR B, DEC-096).
 * The owner runs it; nothing in the application or a deploy runs it.
 *
 *   verify  read-only: for every local file, the object must exist, have the same size and (for all files, or
 *           a random sample with --sample N) the same SHA-256. Needs a credential that can read the bucket.
 *   pull    the reverse of copy, for rollback and restore drills: downloads objects that are missing locally into
 *           --local-dir. It never overwrites or deletes a local file, skips the `live-check/` test prefix, and
 *           needs a credential that may list the bucket.
 *   copy    uploads local files that are missing in the bucket. It never deletes anything, never overwrites a
 *           different object unless --overwrite is given, and skips objects that already match in size. It
 *           refuses to run unless S3_ASSETS_COPY_CONFIRM_BUCKET equals S3_BUCKET.
 *
 * The resized-image `cache` folder is not copied (Vendure rebuilds it). Output is counts only, never keys,
 * names, endpoints or credentials, unless --show-keys is given (then at most 50 problem keys, for the owner's
 * own terminal; do not paste those into chat, since file names can be personal).
 */
export interface LocalFile {
    key: string;
    absolutePath: string;
    size: number;
}

export interface SyncSummary {
    localFiles: number;
    localBytes: number;
    unusualNames: number;
    present: number;
    missing: number;
    sizeMismatch: number;
    hashed: number;
    hashMismatch: number;
    copied: number;
    skippedSame: number;
    conflicts: number;
    errors: number;
    problemKeys: string[];
}

export interface SyncOptions {
    sample?: number;
    overwrite?: boolean;
    concurrency?: number;
}

const CONTENT_TYPES: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
};

const EXCLUDED_TOP_LEVEL = new Set(['cache']);

/** Every file under the assets folder except the disposable `cache` folder; keys use `/` like Vendure's keys. */
export async function listLocalFiles(root: string): Promise<LocalFile[]> {
    const files: LocalFile[] = [];
    const walk = async (directory: string, relative: string[]): Promise<void> => {
        for (const entry of await readdir(directory, { withFileTypes: true })) {
            if (relative.length === 0 && EXCLUDED_TOP_LEVEL.has(entry.name)) continue;
            const absolutePath = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                await walk(absolutePath, [...relative, entry.name]);
            } else if (entry.isFile()) {
                files.push({ key: [...relative, entry.name].join('/'), absolutePath, size: (await stat(absolutePath)).size });
            }
        }
    };
    await walk(root, []);
    return files.sort((a, b) => a.key.localeCompare(b.key));
}

async function sha256OfFile(file: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest('hex');
}

async function sha256OfBody(body: unknown): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of body as AsyncIterable<Uint8Array>) hash.update(chunk);
    return hash.digest('hex');
}

async function inParallel<T>(items: T[], concurrency: number, work: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    await Promise.all(
        Array.from({ length: Math.max(1, concurrency) }, async () => {
            while (next < items.length) {
                const item = items[next++];
                await work(item);
            }
        }),
    );
}

function newClient(config: LiveCheckConfig): S3Client {
    return new S3Client({
        region: config.region,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
        forcePathStyle: config.forcePathStyle,
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
}

async function headObject(client: S3Client, bucket: string, key: string): Promise<{ size: number } | 'missing'> {
    try {
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: head.ContentLength ?? -1 };
    } catch (error) {
        if ((error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404) return 'missing';
        throw error;
    }
}

function emptySummary(files: LocalFile[]): SyncSummary {
    return {
        localFiles: files.length,
        localBytes: files.reduce((total, f) => total + f.size, 0),
        unusualNames: files.filter(f => /[\\\u0000-\u001f]/.test(f.key)).length,
        present: 0,
        missing: 0,
        sizeMismatch: 0,
        hashed: 0,
        hashMismatch: 0,
        copied: 0,
        skippedSame: 0,
        conflicts: 0,
        errors: 0,
        problemKeys: [],
    };
}

export async function verifyAssets(config: LiveCheckConfig, root: string, options: SyncOptions = {}): Promise<SyncSummary> {
    const files = await listLocalFiles(root);
    const summary = emptySummary(files);
    const client = newClient(config);
    const sampled = new Set<string>(
        options.sample === undefined ? files.map(f => f.key) : [...files].sort(() => Math.random() - 0.5).slice(0, options.sample).map(f => f.key),
    );
    try {
        await inParallel(files, options.concurrency ?? 4, async file => {
            try {
                const head = await headObject(client, config.bucket, file.key);
                if (head === 'missing') {
                    summary.missing += 1;
                    summary.problemKeys.push(file.key);
                    return;
                }
                summary.present += 1;
                if (head.size !== file.size) {
                    summary.sizeMismatch += 1;
                    summary.problemKeys.push(file.key);
                    return;
                }
                if (sampled.has(file.key)) {
                    const got = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: file.key }));
                    summary.hashed += 1;
                    if ((await sha256OfBody(got.Body)) !== (await sha256OfFile(file.absolutePath))) {
                        summary.hashMismatch += 1;
                        summary.problemKeys.push(file.key);
                    }
                }
            } catch {
                summary.errors += 1;
                summary.problemKeys.push(file.key);
            }
        });
    } finally {
        client.destroy();
    }
    return summary;
}

export async function copyAssets(config: LiveCheckConfig, root: string, options: SyncOptions = {}): Promise<SyncSummary> {
    const files = await listLocalFiles(root);
    const summary = emptySummary(files);
    const client = newClient(config);
    try {
        await inParallel(files, options.concurrency ?? 4, async file => {
            try {
                const head = await headObject(client, config.bucket, file.key);
                if (head !== 'missing') {
                    if (head.size === file.size) {
                        summary.skippedSame += 1;
                        return;
                    }
                    if (!options.overwrite) {
                        summary.conflicts += 1;
                        summary.problemKeys.push(file.key);
                        return;
                    }
                }
                await new Upload({
                    client,
                    params: {
                        Bucket: config.bucket,
                        Key: file.key,
                        Body: createReadStream(file.absolutePath),
                        ContentType: CONTENT_TYPES[path.extname(file.key).toLowerCase()] ?? 'application/octet-stream',
                    },
                    partSize: 5 * 1024 * 1024,
                    queueSize: 2,
                }).done();
                summary.copied += 1;
            } catch {
                summary.errors += 1;
                summary.problemKeys.push(file.key);
            }
        });
    } finally {
        client.destroy();
    }
    return summary;
}

export async function pullAssets(config: LiveCheckConfig, root: string, options: SyncOptions = {}): Promise<SyncSummary> {
    const client = newClient(config);
    const summary = emptySummary([]);
    const keys: string[] = [];
    try {
        let token: string | undefined;
        do {
            const page = await client.send(new ListObjectsV2Command({ Bucket: config.bucket, ContinuationToken: token }));
            keys.push(...(page.Contents ?? []).map(o => o.Key!).filter(key => key && !key.endsWith('/') && !key.startsWith('live-check/')));
            token = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (token);
        summary.localFiles = keys.length;
        await inParallel(keys, options.concurrency ?? 4, async key => {
            try {
                const target = path.join(root, ...key.split('/'));
                if (!path.resolve(target).startsWith(path.resolve(root) + path.sep)) {
                    summary.errors += 1; // a key that would leave the target folder is never written
                    return;
                }
                const exists = await stat(target).then(
                    () => true,
                    () => false,
                );
                if (exists) {
                    summary.skippedSame += 1;
                    return;
                }
                const got = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
                await mkdir(path.dirname(target), { recursive: true });
                await pipeline(got.Body as NodeJS.ReadableStream, createWriteStream(target, { flags: 'wx' }));
                summary.copied += 1;
            } catch {
                summary.errors += 1;
                summary.problemKeys.push(key);
            }
        });
    } finally {
        client.destroy();
    }
    return summary;
}

export function formatSummary(mode: 'verify' | 'copy' | 'pull', summary: SyncSummary): string[] {
    const mib = (summary.localBytes / (1024 * 1024)).toFixed(1);
    const lines =
        mode === 'pull'
            ? [`Objects in the bucket: ${summary.localFiles}`]
            : [`Local files: ${summary.localFiles} (${mib} MiB, the resized-image cache folder excluded)`];
    if (summary.unusualNames > 0) {
        lines.push(`WARN  ${summary.unusualNames} local file name(s) contain a backslash or control character; check them before the cutover`);
    }
    if (mode === 'verify') {
        lines.push(
            `Present in the bucket: ${summary.present}; missing: ${summary.missing}; size mismatch: ${summary.sizeMismatch}`,
            `Checksum compared (SHA-256): ${summary.hashed}; mismatch: ${summary.hashMismatch}; errors: ${summary.errors}`,
        );
    } else if (mode === 'pull') {
        lines.push(`Downloaded: ${summary.copied}; already present locally (left untouched): ${summary.skippedSame}; errors: ${summary.errors}`);
    } else {
        lines.push(
            `Copied: ${summary.copied}; already present with the same size: ${summary.skippedSame}`,
            `Different object already in the bucket (not overwritten): ${summary.conflicts}; errors: ${summary.errors}`,
        );
    }
    const ok =
        summary.missing + summary.sizeMismatch + summary.hashMismatch + summary.errors + summary.conflicts === 0 && summary.unusualNames === 0;
    lines.push(ok ? `RESULT: PASS` : `RESULT: FAIL (see the counts above)`);
    return lines;
}

function argValue(argv: string[], name: string): string | undefined {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
}

export async function main(argv: string[], processEnv: EnvVars, write: (line: string) => void = line => console.log(line)): Promise<number> {
    const mode = argv[0];
    if (mode !== 'verify' && mode !== 'copy' && mode !== 'pull') {
        write('FAIL  Usage: s3:assets <verify|copy|pull> --local-dir <path> [--env-file <path>] [--sample <n>] [--overwrite] [--show-keys]');
        return 2;
    }
    const localDir = argValue(argv, '--local-dir');
    if (!localDir) {
        write('FAIL  --local-dir is required');
        return 2;
    }
    let env: EnvVars = { ...processEnv };
    const envFile = argValue(argv, '--env-file');
    if (envFile) {
        try {
            env = { ...parseEnvFile(readFileSync(envFile)), ...processEnv };
        } catch {
            write('FAIL  the --env-file could not be read');
            return 2;
        }
    }
    // The same S3_* validation as the server; the confirmation variable differs per mode.
    const confirm = mode === 'copy' ? env.S3_ASSETS_COPY_CONFIRM_BUCKET : env.S3_BUCKET; // pull and verify only read the bucket
    const { config, problems } = configFromEnv({ ...env, S3_LIVE_CHECK_CONFIRM_BUCKET: confirm });
    if (!config) {
        const names = problems.map(p => p.replace('S3_LIVE_CHECK_CONFIRM_BUCKET', mode === 'copy' ? 'S3_ASSETS_COPY_CONFIRM_BUCKET' : 'S3_BUCKET'));
        write(`FAIL  Not run. Missing or invalid settings: ${names.join(', ')}`);
        return 2;
    }
    const sampleText = argValue(argv, '--sample');
    const sample = sampleText === undefined ? undefined : Number(sampleText);
    if (sample !== undefined && (!Number.isInteger(sample) || sample < 0)) {
        write('FAIL  --sample must be a whole number');
        return 2;
    }

    write(`S3 asset ${mode}`);
    let summary: SyncSummary;
    try {
        const options = { sample, overwrite: argv.includes('--overwrite') };
        const target = path.resolve(localDir);
        summary = mode === 'verify' ? await verifyAssets(config, target, options) : mode === 'copy' ? await copyAssets(config, target, options) : await pullAssets(config, target, options);
    } catch (error) {
        write(`FAIL  Stopped: ${describeError(error)}`);
        return 1;
    }
    formatSummary(mode, summary).forEach(write);
    if (argv.includes('--show-keys') && summary.problemKeys.length > 0) {
        write(`Problem keys (first 50 of ${summary.problemKeys.length}):`);
        summary.problemKeys.slice(0, 50).forEach(key => write(`  ${key}`));
    }
    const failed =
        summary.missing + summary.sizeMismatch + summary.hashMismatch + summary.errors + summary.conflicts > 0 || summary.unusualNames > 0;
    return failed ? 1 : 0;
}

if (require.main === module) {
    main(process.argv.slice(2), process.env).then(
        code => process.exit(code),
        () => {
            console.log('FAIL  The tool stopped on an unexpected error.');
            process.exit(1);
        },
    );
}
