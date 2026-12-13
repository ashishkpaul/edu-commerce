import { Job } from '@vendure/core';
import { BullMQJobQueuePlugin } from '@vendure/job-queue-plugin/package/bullmq';
import { BULLMQ_PLUGIN_OPTIONS } from '@vendure/job-queue-plugin/package/bullmq/constants';
import { BullMQJobQueueStrategy } from '@vendure/job-queue-plugin/package/bullmq/bullmq-job-queue-strategy';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createJobQueuePlugin } from '../job-queue.config';

/**
 * Runs against a real Redis (ADR-019 Validation: parity and payload hygiene). Skipped when REDIS_HOST is
 * not set, so a plain `vitest run` still works on a laptop. In CI set REDIS_HOST (and REDIS_PORT).
 */
const REDIS_HOST = process.env.REDIS_HOST;
const PREFIX = `saa9vi-test-${process.pid}`;

describe.skipIf(!REDIS_HOST)('BullMQ strategy against real Redis (Task 11.1)', () => {
    let strategy: BullMQJobQueueStrategy;
    let inspector: Redis;
    const port = Number(process.env.REDIS_PORT ?? 6379);

    beforeAll(async () => {
        createJobQueuePlugin(
            { REDIS_HOST, REDIS_PORT: String(port), REDIS_QUEUE_PREFIX: PREFIX },
            true,
        );
        const options = BullMQJobQueuePlugin as any;
        const injector = {
            get: (token: unknown) => {
                if (token === BULLMQ_PLUGIN_OPTIONS) return options.options;
                // Stand-ins for the plugin's RedisHealthIndicator and JobListIndexService.
                return { isHealthy: async () => ({ redis: { status: 'up' } }), register: () => undefined, close: async () => undefined };
            },
        } as any;
        strategy = new BullMQJobQueueStrategy();
        await strategy.init(injector);
        inspector = new Redis({ host: REDIS_HOST!, port });
    });

    afterAll(async () => {
        if (inspector) {
            const keys = await inspector.keys(`${PREFIX}:*`);
            if (keys.length) await inspector.del(...keys);
            inspector.disconnect();
        }
        await strategy?.destroy();
    });

    it('stores jobs under the environment prefix, never the shared "bull" prefix, with ids-only payload and retries', async () => {
        const job = new Job({ queueName: 'razorpay-webhook', data: { inboxId: 42 }, retries: 0 });
        const added = await strategy.add(job);
        expect(added.id).toBeDefined();

        const keys = await inspector.keys(`${PREFIX}:*`);
        expect(keys.length).toBeGreaterThan(0);
        const hash = await inspector.hgetall(`${PREFIX}:vendure-job-queue:${added.id}`);
        expect(JSON.parse(hash.data)).toEqual({ inboxId: 42 });
        expect(JSON.parse(hash.opts).attempts).toBe(9); // 8 retries + first attempt
        const bullKeys = (await inspector.keys('bull:vendure-job-queue*')).filter(k => k.includes(String(added.id)));
        expect(bullKeys).toEqual([]);
    });

    it('processes a queued job through a started worker and completes it', async () => {
        const handled = new Promise<unknown>(resolve => {
            void strategy.start('integration-queue', async j => {
                resolve(j.data);
            });
        });
        await strategy.add(new Job({ queueName: 'integration-queue', data: { fulfillmentId: 7 }, retries: 0 }));
        await expect(handled).resolves.toEqual({ fulfillmentId: 7 });
    });
});
