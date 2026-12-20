import { DefaultJobQueuePlugin, Job } from '@vendure/core';
import { BullMQJobQueuePlugin } from '@vendure/job-queue-plugin/package/bullmq';

/**
 * Job queue selection (ADR-019 §1, Task 11.1).
 *
 *  - `REDIS_HOST` set          -> BullMQ on Redis, in any environment (this is also the CI path).
 *  - no `REDIS_HOST`, dev only -> Vendure's database-backed default queue.
 *  - no `REDIS_HOST`, not dev  -> refuse to start (see `getMissingRedisEnv`).
 *
 * Environment variables are read in `vendure-config.ts` only and passed in here, so this module is
 * pure and unit-testable.
 */
export type EnvVars = Record<string, string | undefined>;

export interface RedisSettings {
    host: string;
    port: number;
    password?: string;
    db: number;
    tls: boolean;
    /** Namespaces every BullMQ key, so environments sharing a Redis by mistake never consume each other's jobs. */
    prefix: string;
}

/** Completed jobs are removed after 24 h, failed jobs after 7 days, not BullMQ's 30-day default (ADR-019 §1.4, ADR-017 §8.2). */
export const REMOVE_ON_COMPLETE_SECONDS = 24 * 60 * 60;
export const REMOVE_ON_FAIL_SECONDS = 7 * 24 * 60 * 60;

/** BullMQ's own default prefix. Using it in production would let any other BullMQ app on the Redis collide. */
const FORBIDDEN_PREFIXES = new Set(['bull']);
const PREFIX_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]{1,62}$/;

/**
 * Names of required Redis variables that are missing or invalid, for `assertProdEnv()` (production-env.ts).
 * Returns an empty list in dev, where Redis is optional.
 */
export function getMissingRedisEnv(env: EnvVars, isDev: boolean): string[] {
    if (isDev) {
        return [];
    }
    const problems: string[] = [];
    if (!env.REDIS_HOST?.trim()) {
        problems.push('REDIS_HOST');
    }
    // Password is mandatory unless operations explicitly declares the Redis network private.
    if (!env.REDIS_PASSWORD?.trim() && env.REDIS_ALLOW_NO_PASSWORD !== 'true') {
        problems.push('REDIS_PASSWORD (or REDIS_ALLOW_NO_PASSWORD=true for a private network)');
    }
    const prefix = env.REDIS_QUEUE_PREFIX?.trim();
    if (!prefix) {
        problems.push('REDIS_QUEUE_PREFIX');
    } else if (!PREFIX_PATTERN.test(prefix) || FORBIDDEN_PREFIXES.has(prefix.toLowerCase())) {
        problems.push('REDIS_QUEUE_PREFIX (must be 2-63 letters, digits, ":", "_" or "-", and not "bull")');
    }
    return problems;
}

function parseIntegerEnv(env: EnvVars, name: string, fallback: number, min: number, max: number): number {
    const raw = env[name]?.trim();
    if (!raw) {
        return fallback;
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${name} must be an integer between ${min} and ${max}`);
    }
    return value;
}

/** Redis settings from the environment, or `undefined` when no Redis is configured (dev fallback). */
export function resolveRedisSettings(env: EnvVars, isDev: boolean): RedisSettings | undefined {
    const host = env.REDIS_HOST?.trim();
    if (!host) {
        if (isDev) {
            return undefined;
        }
        throw new Error('REDIS_HOST is required outside development (ADR-019 §1)');
    }
    const prefix = env.REDIS_QUEUE_PREFIX?.trim() || (isDev ? 'saa9vi-dev' : '');
    if (!prefix || !PREFIX_PATTERN.test(prefix) || FORBIDDEN_PREFIXES.has(prefix.toLowerCase())) {
        throw new Error('REDIS_QUEUE_PREFIX is missing or invalid');
    }
    return {
        host,
        port: parseIntegerEnv(env, 'REDIS_PORT', 6379, 1, 65535),
        password: env.REDIS_PASSWORD?.trim() || undefined,
        db: parseIntegerEnv(env, 'REDIS_DB', 0, 0, 15),
        tls: env.REDIS_TLS === 'true',
        prefix,
    };
}

/**
 * Retry counts per queue (BullMQ `attempts` = retries + 1, exponential backoff from 1 s).
 * Provider calls and webhook processing get more attempts than email. Starting values, tuned from the pilot.
 */
const RETRIES_BY_QUEUE: Array<{ match: (queueName: string) => boolean; retries: number }> = [
    { match: q => q.startsWith('razorpay-') || q.startsWith('payment-'), retries: 8 },
    { match: q => q.startsWith('dispatch-') || q.startsWith('fulfilment-'), retries: 8 },
    { match: q => q === 'send-email', retries: 3 },
];

export function retriesForQueue(queueName: string, job: Pick<Job, 'retries'>): number {
    const configured = RETRIES_BY_QUEUE.find(rule => rule.match(queueName))?.retries ?? 0;
    return Math.max(job.retries ?? 0, configured);
}

export function createJobQueuePlugin(env: EnvVars, isDev: boolean) {
    const redis = resolveRedisSettings(env, isDev);
    if (!redis) {
        return DefaultJobQueuePlugin.init({ useDatabaseForBuffer: true });
    }
    return BullMQJobQueuePlugin.init({
        connection: {
            host: redis.host,
            port: redis.port,
            password: redis.password,
            db: redis.db,
            ...(redis.tls ? { tls: {} } : {}),
            // Required by BullMQ for blocking worker connections.
            maxRetriesPerRequest: null,
        },
        queueOptions: { prefix: redis.prefix },
        workerOptions: {
            prefix: redis.prefix,
            removeOnComplete: { age: REMOVE_ON_COMPLETE_SECONDS },
            removeOnFail: { age: REMOVE_ON_FAIL_SECONDS },
        },
        setRetries: retriesForQueue,
    });
}
