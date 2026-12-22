import { createHash, randomInt, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { link, lstat, mkdir, readdir, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

import { GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { parse as parseEnvFile } from 'dotenv';

import { EnvVars } from './asset-storage.config';
import { configFromEnv, describeError, LiveCheckConfig } from './s3-live-check';

/**
 * Copies, verifies and restores the existing local assets (`apps/server/static/assets`) against the S3 bucket,
 * keeping every key exactly as it is on disk, so no stored asset identifier changes (AI-GUIDE Task 11.3 PR B,
 * DEC-096). The owner runs it; nothing in the application or a deploy runs it.
 *
 *   verify          read-only: for every local file, the object must exist, have the same size and the same
 *                   SHA-256. Hashing covers every file unless --sample N is given (rehearsals only: a sampled
 *                   run says so in its result and prints its seed so it can be repeated with --seed).
 *   copy            uploads local files that are missing in the bucket. It never deletes anything. An object that
 *                   already exists is skipped only when its SHA-256 equals the local file's; a different object
 *                   (any size) is a conflict and is not overwritten unless --overwrite is given. It refuses to
 *                   run unless S3_ASSETS_COPY_CONFIRM_BUCKET equals S3_BUCKET.
 *   pull            the reverse of copy, for rollback and restore drills: downloads objects missing locally into
 *                   --local-dir. Each file is written to a temporary file in its folder, checked for its full
 *                   size, then linked into place without replacing anything. It never overwrites or deletes a
 *                   local file, refuses names that would leave the folder or pass through a symbolic link, and
 *                   downloads `live-check/` keys too unless --skip-live-check is given (it warns when it sees
 *                   them). Needs a credential that may list the bucket.
 *   manifest        writes a SHA-256 manifest of the local folder (a new file, never overwritten, mode 0600).
 *   check-manifest  compares a folder with a manifest: files missing, files changed, files not in the manifest
 *                   (after a rollback these are the uploads made since the cutover; --strict fails on them).
 *
 * The resized-image `cache` folder is not copied or listed (Vendure rebuilds it). Output is counts only, never
 * keys, names, endpoints or credentials, unless --show-keys is given (then at most 50 problem keys, for the
 * owner's own terminal; do not paste those into chat, since file names can be personal).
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
    liveCheckKeys: number;
    skippedLiveCheck: number;
    /** True when only some files were hashed (a --sample run). */
    sampled: boolean;
    seed?: number;
    problemKeys: string[];
}

export interface SyncOptions {
    sample?: number;
    seed?: number;
    overwrite?: boolean;
    concurrency?: number;
    skipLiveCheck?: boolean;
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
/** Temporary files of an interrupted `pull`; never part of the assets. */
const PULL_TEMP_FILE = /^\..+\.pull-[0-9a-f-]{36}\.tmp$/;

/** Every file under the assets folder except the disposable `cache` folder; keys use `/` like Vendure's keys. */
export async function listLocalFiles(root: string): Promise<LocalFile[]> {
    const files: LocalFile[] = [];
    const walk = async (directory: string, relative: string[]): Promise<void> => {
        for (const entry of await readdir(directory, { withFileTypes: true })) {
            if (relative.length === 0 && EXCLUDED_TOP_LEVEL.has(entry.name)) continue;
            if (PULL_TEMP_FILE.test(entry.name)) continue;
            const absolutePath = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                await walk(absolutePath, [...relative, entry.name]);
            } else if (entry.isFile()) {
                files.push({ key: [...relative, entry.name].join('/'), absolutePath, size: (await stat(absolutePath)).size });
            }
        }
    };
    await walk(root, []);
    return files.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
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

async function remoteSha256(client: S3Client, bucket: string, key: string): Promise<string> {
    const got = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return sha256OfBody(got.Body);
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
        liveCheckKeys: 0,
        skippedLiveCheck: 0,
        sampled: false,
        problemKeys: [],
    };
}

/** A small deterministic generator (mulberry32), so a sampled run can be repeated from its printed seed. */
function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Which keys to hash: all of them, or `sample` of them chosen reproducibly from `seed`. */
export function chooseSample(keys: string[], sample: number | undefined, seed: number): Set<string> {
    if (sample === undefined) return new Set(keys);
    const random = seededRandom(seed);
    const shuffled = [...keys].sort();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return new Set(shuffled.slice(0, sample));
}

export async function verifyAssets(config: LiveCheckConfig, root: string, options: SyncOptions = {}): Promise<SyncSummary> {
    const files = await listLocalFiles(root);
    const summary = emptySummary(files);
    summary.sampled = options.sample !== undefined;
    summary.seed = options.seed ?? randomInt(1, 2 ** 31);
    const client = newClient(config);
    const hashed = chooseSample(
        files.map(f => f.key),
        options.sample,
        summary.seed,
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
                if (hashed.has(file.key)) {
                    const remote = await remoteSha256(client, config.bucket, file.key);
                    summary.hashed += 1;
                    if (remote !== (await sha256OfFile(file.absolutePath))) {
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
                    // An existing object is "the same" only when its content is. A matching size proves nothing.
                    let identical = false;
                    if (head.size === file.size) {
                        const remote = await remoteSha256(client, config.bucket, file.key);
                        summary.hashed += 1;
                        identical = remote === (await sha256OfFile(file.absolutePath));
                    }
                    if (identical) {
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

/** A bucket key as path segments, or undefined when it could not be a plain relative file path. */
function safeSegments(key: string): string[] | undefined {
    if (!key || key.startsWith('/') || key.includes('\\') || key.includes('\0')) return undefined;
    const segments = key.split('/');
    return segments.every(s => s !== '' && s !== '.' && s !== '..') ? segments : undefined;
}

/** Creates the folders for a file one level at a time and refuses to pass through a symbolic link. */
async function ensureRealDirectory(realRoot: string, folders: string[]): Promise<string> {
    let current = realRoot;
    for (const folder of folders) {
        current = path.join(current, folder);
        let info = await lstat(current).catch(() => undefined);
        if (!info) {
            // Another download may create the same folder at the same moment; that is fine, but it is checked again below.
            await mkdir(current).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'EEXIST') throw error;
            });
            info = await lstat(current);
        }
        if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new Error('unsafe path');
        }
    }
    const resolved = await realpath(current);
    if (resolved !== realRoot && !resolved.startsWith(realRoot + path.sep)) throw new Error('unsafe path');
    return resolved;
}

export async function pullAssets(config: LiveCheckConfig, root: string, options: SyncOptions = {}): Promise<SyncSummary> {
    const client = newClient(config);
    const summary = emptySummary([]);
    const keys: string[] = [];
    try {
        await mkdir(root, { recursive: true });
        const realRoot = await realpath(root);
        let token: string | undefined;
        do {
            const page = await client.send(new ListObjectsV2Command({ Bucket: config.bucket, ContinuationToken: token }));
            for (const object of page.Contents ?? []) {
                const key = object.Key;
                if (!key || key.endsWith('/')) continue;
                if (key.startsWith('live-check/')) {
                    summary.liveCheckKeys += 1;
                    if (options.skipLiveCheck) {
                        summary.skippedLiveCheck += 1;
                        continue;
                    }
                }
                keys.push(key);
            }
            token = page.IsTruncated ? page.NextContinuationToken : undefined;
        } while (token);
        summary.localFiles = keys.length;
        await inParallel(keys, options.concurrency ?? 4, async key => {
            let temporary: string | undefined;
            try {
                const segments = safeSegments(key);
                if (!segments) {
                    summary.errors += 1; // a key that is not a plain relative path is never written
                    return;
                }
                const folder = await ensureRealDirectory(realRoot, segments.slice(0, -1));
                const target = path.join(folder, segments[segments.length - 1]);
                if (await lstat(target).then(() => true, () => false)) {
                    summary.skippedSame += 1; // already there (a symbolic link at the target is left alone too)
                    return;
                }
                const got = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
                temporary = path.join(folder, `.${segments[segments.length - 1].slice(0, 100)}.pull-${randomUUID()}.tmp`);
                await pipeline(got.Body as NodeJS.ReadableStream, createWriteStream(temporary, { flags: 'wx' }));
                if (got.ContentLength === undefined || (await stat(temporary)).size !== got.ContentLength) {
                    throw new Error('incomplete download');
                }
                try {
                    await link(temporary, target); // fails when something appeared at the target meanwhile: never replaces
                    summary.copied += 1;
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
                        summary.skippedSame += 1;
                    } else {
                        throw error;
                    }
                }
            } catch {
                summary.errors += 1;
                summary.problemKeys.push(key);
            } finally {
                if (temporary) await unlink(temporary).catch(() => undefined);
            }
        });
    } finally {
        client.destroy();
    }
    return summary;
}

export interface ManifestEntry {
    key: string;
    size: number;
    sha256: string;
}

/** Writes a SHA-256 manifest (one JSON object per line) of the local folder to a new file, mode 0600. */
export async function writeManifest(root: string, outFile: string): Promise<{ files: number; bytes: number; manifestSha256: string }> {
    const files = await listLocalFiles(root);
    const lines: string[] = [];
    let bytes = 0;
    for (const file of files) {
        lines.push(JSON.stringify({ key: file.key, size: file.size, sha256: await sha256OfFile(file.absolutePath) } satisfies ManifestEntry));
        bytes += file.size;
    }
    const content = lines.length ? `${lines.join('\n')}\n` : '';
    await writeFile(outFile, content, { flag: 'wx', mode: 0o600 });
    return { files: files.length, bytes, manifestSha256: createHash('sha256').update(content).digest('hex') };
}

export interface ManifestCheck {
    manifestFiles: number;
    localFiles: number;
    ok: number;
    missing: number;
    changed: number;
    extra: number;
    problemKeys: string[];
}

export async function checkManifest(root: string, manifestFile: string): Promise<ManifestCheck> {
    const entries = new Map<string, ManifestEntry>();
    for (const line of readFileSync(manifestFile, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        const entry = JSON.parse(line) as ManifestEntry;
        entries.set(entry.key, entry);
    }
    const files = await listLocalFiles(root);
    const result: ManifestCheck = { manifestFiles: entries.size, localFiles: files.length, ok: 0, missing: 0, changed: 0, extra: 0, problemKeys: [] };
    const seen = new Set<string>();
    for (const file of files) {
        const entry = entries.get(file.key);
        if (!entry) {
            result.extra += 1;
            continue;
        }
        seen.add(file.key);
        if (entry.size === file.size && entry.sha256 === (await sha256OfFile(file.absolutePath))) {
            result.ok += 1;
        } else {
            result.changed += 1;
            result.problemKeys.push(file.key);
        }
    }
    for (const key of entries.keys()) {
        if (!seen.has(key)) {
            result.missing += 1;
            result.problemKeys.push(key);
        }
    }
    return result;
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
            `Checksum compared (SHA-256): ${summary.hashed} of ${summary.present - summary.sizeMismatch}; mismatch: ${summary.hashMismatch}; errors: ${summary.errors}`,
            summary.sampled ? `Full SHA-256 comparison: NO (sampled run, seed ${summary.seed}; repeat with --seed ${summary.seed})` : 'Full SHA-256 comparison: yes',
        );
    } else if (mode === 'pull') {
        lines.push(`Downloaded: ${summary.copied}; already present locally (left untouched): ${summary.skippedSame}; errors: ${summary.errors}`);
        if (summary.liveCheckKeys > 0) {
            lines.push(
                summary.skippedLiveCheck > 0
                    ? `WARN  ${summary.skippedLiveCheck} object(s) under live-check/ were skipped on request (--skip-live-check)`
                    : `WARN  ${summary.liveCheckKeys} object(s) under live-check/ were downloaded; they are leftovers of the compatibility check and should not be in a production bucket`,
            );
        }
    } else {
        lines.push(
            `Copied: ${summary.copied}; already present with identical content (SHA-256): ${summary.skippedSame}`,
            `Different object already in the bucket (not overwritten): ${summary.conflicts}; errors: ${summary.errors}`,
        );
    }
    const ok =
        summary.missing + summary.sizeMismatch + summary.hashMismatch + summary.errors + summary.conflicts === 0 && summary.unusualNames === 0;
    if (!ok) {
        lines.push('RESULT: FAIL (see the counts above)');
    } else if (mode === 'verify' && summary.sampled) {
        lines.push('RESULT: PASS for the sample only; this is rehearsal evidence, not acceptable for the cutover (run without --sample)');
    } else {
        lines.push('RESULT: PASS');
    }
    return lines;
}

function argValue(argv: string[], name: string): string | undefined {
    const index = argv.indexOf(name);
    return index >= 0 ? argv[index + 1] : undefined;
}

function wholeNumber(argv: string[], name: string): { value?: number; invalid: boolean } {
    const text = argValue(argv, name);
    if (text === undefined) return { invalid: argv.includes(name) };
    const value = Number(text);
    return Number.isInteger(value) && value >= 0 ? { value, invalid: false } : { invalid: true };
}

const USAGE =
    'FAIL  Usage: s3:assets <verify|copy|pull|manifest|check-manifest> --local-dir <path> [--env-file <path>] [--sample <n>] [--seed <n>] [--overwrite] [--skip-live-check] [--out <file>] [--manifest <file>] [--strict] [--show-keys]';

export async function main(argv: string[], processEnv: EnvVars, write: (line: string) => void = line => console.log(line)): Promise<number> {
    const mode = argv[0];
    if (!['verify', 'copy', 'pull', 'manifest', 'check-manifest'].includes(mode ?? '')) {
        write(USAGE);
        return 2;
    }
    const localDir = argValue(argv, '--local-dir');
    if (!localDir) {
        write('FAIL  --local-dir is required');
        return 2;
    }
    const target = path.resolve(localDir);

    // Modes that never touch the bucket need no S3 settings.
    if (mode === 'manifest') {
        const out = argValue(argv, '--out');
        if (!out) {
            write('FAIL  --out <file> is required');
            return 2;
        }
        try {
            const written = await writeManifest(target, path.resolve(out));
            write('S3 asset manifest');
            write(`Files: ${written.files} (${(written.bytes / (1024 * 1024)).toFixed(1)} MiB); manifest SHA-256: ${written.manifestSha256}`);
            write('RESULT: PASS (keep the manifest with the backup; it lists file names, so do not paste it into chat)');
            return 0;
        } catch (error) {
            write(`FAIL  The manifest was not written (${(error as NodeJS.ErrnoException).code === 'EEXIST' ? 'the output file already exists' : 'could not read the folder or write the file'})`);
            return 1;
        }
    }
    if (mode === 'check-manifest') {
        const manifest = argValue(argv, '--manifest');
        if (!manifest) {
            write('FAIL  --manifest <file> is required');
            return 2;
        }
        let result: ManifestCheck;
        try {
            result = await checkManifest(target, path.resolve(manifest));
        } catch {
            write('FAIL  The manifest or the folder could not be read');
            return 1;
        }
        write('S3 asset manifest check');
        write(`Manifest files: ${result.manifestFiles}; folder files: ${result.localFiles}`);
        write(`Identical: ${result.ok}; missing from the folder: ${result.missing}; changed: ${result.changed}; not in the manifest: ${result.extra}`);
        const strict = argv.includes('--strict');
        const failed = result.missing + result.changed > 0 || (strict && result.extra > 0);
        write(
            failed
                ? 'RESULT: FAIL (see the counts above)'
                : result.extra > 0
                  ? `RESULT: PASS (every manifest file is present and unchanged; ${result.extra} file(s) are not in the manifest, which is expected for uploads made after it was taken)`
                  : 'RESULT: PASS',
        );
        if (argv.includes('--show-keys') && result.problemKeys.length > 0) {
            write(`Problem keys (first 50 of ${result.problemKeys.length}):`);
            result.problemKeys.slice(0, 50).forEach(key => write(`  ${key}`));
        }
        return failed ? 1 : 0;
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
        write('Settings are read only from the environment or from a file named with --env-file <absolute path>; the server .env is not read unless you name it.');
        return 2;
    }
    const sample = wholeNumber(argv, '--sample');
    const seed = wholeNumber(argv, '--seed');
    if (sample.invalid || seed.invalid) {
        write('FAIL  --sample and --seed must be whole numbers');
        return 2;
    }

    write(`S3 asset ${mode}`);
    let summary: SyncSummary;
    try {
        const options: SyncOptions = {
            sample: sample.value,
            seed: seed.value,
            overwrite: argv.includes('--overwrite'),
            skipLiveCheck: argv.includes('--skip-live-check'),
        };
        summary =
            mode === 'verify'
                ? await verifyAssets(config, target, options)
                : mode === 'copy'
                  ? await copyAssets(config, target, options)
                  : await pullAssets(config, target, options);
    } catch (error) {
        write(`FAIL  Stopped: ${describeError(error)}`);
        return 1;
    }
    formatSummary(mode as 'verify' | 'copy' | 'pull', summary).forEach(write);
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
