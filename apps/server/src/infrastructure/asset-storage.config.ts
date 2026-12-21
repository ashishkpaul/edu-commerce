import path from 'node:path';

import { AssetServerOptions, configureS3AssetStorage } from '@vendure/asset-server-plugin';

/**
 * Asset storage selection (ADR-019 §2, AI-GUIDE Task 11.3, DEC-096).
 *
 *  - development      -> Vendure's default local-disk strategy (`apps/server/static/assets`).
 *  - not development  -> Vendure's own S3 strategy (`configureS3AssetStorage`), for any S3-compatible provider.
 *                        Production uses OCI Object Storage (Mumbai) through its S3 compatibility API.
 *                        Never a silent fall back to local disk: incomplete settings stop the server at startup.
 *
 * The bucket is private. Vendure's `/assets` route reads from it and serves the files, so `ASSET_URL_PREFIX`
 * keeps pointing at that route. The application never creates the bucket and its credential should not be able
 * to: Vendure 3.9.0 tries `CreateBucket` when `HeadBucket` fails and only logs if that fails too, so the bucket
 * is provisioned separately and a startup error about the bucket means the credential or bucket name is wrong.
 *
 * Environment variables are read in `vendure-config.ts` only and passed in here, so this module is pure and
 * unit-testable. Problems name variables, never values.
 */
export type EnvVars = Record<string, string | undefined>;

/** Always required outside development. */
const REQUIRED_S3_ENV = ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const;

function isBlank(value: string | undefined): boolean {
    return !value || value.trim() === '';
}

/** Problems with the S3 settings, one readable entry each. Empty in development and when everything is in order. */
export function getMissingAssetStorageEnv(env: EnvVars, isDev: boolean): string[] {
    if (isDev) {
        return [];
    }
    const problems: string[] = REQUIRED_S3_ENV.filter(name => isBlank(env[name]));

    const bucket = env.S3_BUCKET?.trim();
    if (bucket && /[\s/]/.test(bucket)) {
        problems.push('S3_BUCKET (the bucket name only, without spaces, a path or a URL)');
    }

    // Optional: only providers other than AWS need an endpoint (OCI does). It must be an https origin.
    if (!isBlank(env.S3_ENDPOINT)) {
        let valid = false;
        try {
            const url = new URL(env.S3_ENDPOINT!.trim());
            valid = url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
        } catch {
            valid = false;
        }
        if (!valid) {
            problems.push('S3_ENDPOINT (an https origin, without credentials, path, query or fragment)');
        }
    }

    // Optional, default false. Some providers need path-style addressing; the live compatibility check decides.
    if (!isBlank(env.S3_FORCE_PATH_STYLE) && !['true', 'false'].includes(env.S3_FORCE_PATH_STYLE!.trim().toLowerCase())) {
        problems.push('S3_FORCE_PATH_STYLE (must be true or false)');
    }

    return problems;
}

/**
 * The options for the one `AssetServerPlugin` registration. The local upload directory stays in both modes:
 * Vendure also keeps its disposable resized-image cache there, and the directory is the same path as before.
 */
export function createAssetServerOptions(env: EnvVars, isDev: boolean): AssetServerOptions {
    const problems = getMissingAssetStorageEnv(env, isDev);
    if (problems.length > 0) {
        // vendure-config.ts also runs the production checks, which report the same problems first. This guard
        // keeps the factory safe on its own: it can never return a local-disk configuration outside development.
        throw new Error(`Missing or invalid asset storage environment variables: ${problems.join(', ')}`);
    }

    const base: AssetServerOptions = {
        route: 'assets',
        assetUploadDir: path.join(__dirname, '../../static/assets'),
        assetUrlPrefix: isDev ? undefined : env.ASSET_URL_PREFIX,
    };
    if (isDev) {
        return base;
    }

    const endpoint = env.S3_ENDPOINT?.trim();
    return {
        ...base,
        storageStrategyFactory: configureS3AssetStorage({
            bucket: env.S3_BUCKET!.trim(),
            credentials: {
                accessKeyId: env.S3_ACCESS_KEY_ID!.trim(),
                secretAccessKey: env.S3_SECRET_ACCESS_KEY!.trim(),
            },
            nativeS3Configuration: {
                region: env.S3_REGION!.trim(),
                ...(endpoint ? { endpoint } : {}),
                forcePathStyle: env.S3_FORCE_PATH_STYLE?.trim().toLowerCase() === 'true',
            },
        }),
    };
}
