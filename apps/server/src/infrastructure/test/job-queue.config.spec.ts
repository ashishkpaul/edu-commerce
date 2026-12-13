import { DefaultJobQueuePlugin } from '@vendure/core';
import { BullMQJobQueuePlugin } from '@vendure/job-queue-plugin/package/bullmq';
import { describe, expect, it } from 'vitest';

import {
    createJobQueuePlugin,
    getMissingRedisEnv,
    REMOVE_ON_COMPLETE_SECONDS,
    REMOVE_ON_FAIL_SECONDS,
    resolveRedisSettings,
    retriesForQueue,
} from '../job-queue.config';

const prodEnv = {
    REDIS_HOST: 'redis.internal',
    REDIS_PASSWORD: 'secret',
    REDIS_QUEUE_PREFIX: 'saa9vi-prod',
};

describe('job queue configuration (ADR-019 §1, Task 11.1)', () => {
    describe('getMissingRedisEnv', () => {
        it('requires nothing in dev', () => {
            expect(getMissingRedisEnv({}, true)).toEqual([]);
        });

        it('requires host, password and prefix in production', () => {
            const missing = getMissingRedisEnv({}, false);
            expect(missing).toHaveLength(3);
            expect(missing[0]).toBe('REDIS_HOST');
            expect(getMissingRedisEnv(prodEnv, false)).toEqual([]);
        });

        it('allows a missing password only when the private network is declared explicitly', () => {
            const { REDIS_PASSWORD: _omit, ...noPassword } = prodEnv;
            expect(getMissingRedisEnv(noPassword, false)).toHaveLength(1);
            expect(getMissingRedisEnv({ ...noPassword, REDIS_ALLOW_NO_PASSWORD: 'true' }, false)).toEqual([]);
            expect(getMissingRedisEnv({ ...noPassword, REDIS_ALLOW_NO_PASSWORD: 'yes' }, false)).toHaveLength(1);
        });

        it('rejects BullMQ default and malformed prefixes', () => {
            for (const REDIS_QUEUE_PREFIX of ['bull', 'BULL', 'a', 'has space', 'x/y']) {
                expect(getMissingRedisEnv({ ...prodEnv, REDIS_QUEUE_PREFIX }, false)).toHaveLength(1);
            }
        });
    });

    describe('resolveRedisSettings', () => {
        it('returns undefined in dev without Redis and throws outside dev', () => {
            expect(resolveRedisSettings({}, true)).toBeUndefined();
            expect(() => resolveRedisSettings({}, false)).toThrow(/REDIS_HOST is required/);
        });

        it('parses connection settings and defaults', () => {
            expect(resolveRedisSettings(prodEnv, false)).toEqual({
                host: 'redis.internal',
                port: 6379,
                password: 'secret',
                db: 0,
                tls: false,
                prefix: 'saa9vi-prod',
            });
            const tls = resolveRedisSettings({ ...prodEnv, REDIS_PORT: '6380', REDIS_TLS: 'true', REDIS_DB: '2' }, false);
            expect(tls).toMatchObject({ port: 6380, tls: true, db: 2 });
        });

        it('gives dev with Redis a safe default prefix but never lets production omit it', () => {
            expect(resolveRedisSettings({ REDIS_HOST: 'localhost' }, true)?.prefix).toBe('saa9vi-dev');
            expect(() => resolveRedisSettings({ REDIS_HOST: 'localhost' }, false)).toThrow(/REDIS_QUEUE_PREFIX/);
        });

        it('rejects out-of-range numeric settings', () => {
            expect(() => resolveRedisSettings({ ...prodEnv, REDIS_PORT: '99999' }, false)).toThrow(/REDIS_PORT/);
            expect(() => resolveRedisSettings({ ...prodEnv, REDIS_DB: 'x' }, false)).toThrow(/REDIS_DB/);
        });
    });

    describe('createJobQueuePlugin', () => {
        it('uses the database queue only in dev without Redis', () => {
            expect(createJobQueuePlugin({}, true)).toBe(DefaultJobQueuePlugin);
            expect(() => createJobQueuePlugin({}, false)).toThrow();
        });

        it('uses BullMQ with prefix, retention and no password leak into other options when Redis is set', () => {
            const plugin = createJobQueuePlugin(prodEnv, false);
            expect(plugin).toBe(BullMQJobQueuePlugin);
            const options = (BullMQJobQueuePlugin as any).options;
            expect(options.connection).toMatchObject({
                host: 'redis.internal',
                password: 'secret',
                maxRetriesPerRequest: null,
            });
            expect(options.queueOptions.prefix).toBe('saa9vi-prod');
            expect(options.workerOptions.prefix).toBe('saa9vi-prod');
            expect(options.workerOptions.removeOnComplete).toEqual({ age: REMOVE_ON_COMPLETE_SECONDS });
            expect(options.workerOptions.removeOnFail).toEqual({ age: REMOVE_ON_FAIL_SECONDS });
            expect(REMOVE_ON_COMPLETE_SECONDS).toBe(86_400);
            expect(REMOVE_ON_FAIL_SECONDS).toBe(604_800);
        });
    });

    describe('retriesForQueue', () => {
        it('gives provider and webhook queues more attempts than email, and never lowers a job-specific value', () => {
            expect(retriesForQueue('razorpay-webhook', { retries: 0 })).toBe(8);
            expect(retriesForQueue('dispatch-request', { retries: 0 })).toBe(8);
            expect(retriesForQueue('send-email', { retries: 0 })).toBe(3);
            expect(retriesForQueue('send-email', { retries: 5 })).toBe(5);
            expect(retriesForQueue('update-search-index', { retries: 0 })).toBe(0);
        });
    });
});
