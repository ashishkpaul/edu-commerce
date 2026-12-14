import { createHmac } from 'crypto';
import { describe, expect, it, vi } from 'vitest';

import { RazorpayWebhookInbox } from '../entities/razorpay-webhook-inbox.entity';
import { resolveRazorpayCommerceOptions } from '../razorpay-commerce.options';
import { CredentialCipherService } from '../services/credential-cipher.service';
import {
    razorpayInboxRecoveryScheduledTask,
    RazorpayWebhookService,
} from '../services/razorpay-webhook.service';
import {
    INBOX_RECOVERY_MIN_AGE_SECONDS,
    INBOX_RETRY_BASE_SECONDS,
    INBOX_RETRY_MAX_SECONDS,
    inboxRetryDelaySeconds,
    isInboxRecoverable,
} from '../services/webhook-inbox-recovery';
import { WebhookInboxStatus } from '../types';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const secondsAgo = (s: number) => new Date(NOW.getTime() - s * 1000);
const secondsFromNow = (s: number) => new Date(NOW.getTime() + s * 1000);

describe('webhook inbox recovery rules (Task 11.2, pure)', () => {
    it('backs off exponentially and is capped', () => {
        expect(inboxRetryDelaySeconds(0)).toBe(0);
        expect(inboxRetryDelaySeconds(1)).toBe(INBOX_RETRY_BASE_SECONDS);
        expect(inboxRetryDelaySeconds(2)).toBe(INBOX_RETRY_BASE_SECONDS * 2);
        expect(inboxRetryDelaySeconds(3)).toBe(INBOX_RETRY_BASE_SECONDS * 4);
        expect(inboxRetryDelaySeconds(50)).toBe(INBOX_RETRY_MAX_SECONDS);
        expect(inboxRetryDelaySeconds(Number.NaN)).toBe(0);
    });

    it('recovers a PENDING row only after its backoff and minimum age', () => {
        const base = { status: WebhookInboxStatus.PENDING };
        // fresh row, never attempted, no minimum age: recoverable at once (duplicate-delivery path)
        expect(isInboxRecoverable({ ...base, attempts: 0, updatedAt: NOW }, NOW)).toBe(true);
        // same row for the periodic task: must be older than the minimum age
        expect(
            isInboxRecoverable(
                { ...base, attempts: 0, updatedAt: secondsAgo(5) },
                NOW,
                INBOX_RECOVERY_MIN_AGE_SECONDS,
            ),
        ).toBe(false);
        expect(
            isInboxRecoverable(
                { ...base, attempts: 0, updatedAt: secondsAgo(INBOX_RECOVERY_MIN_AGE_SECONDS) },
                NOW,
                INBOX_RECOVERY_MIN_AGE_SECONDS,
            ),
        ).toBe(true);
        // failed twice: waits 60 s from the last failure
        expect(isInboxRecoverable({ ...base, attempts: 2, updatedAt: secondsAgo(59) }, NOW)).toBe(false);
        expect(isInboxRecoverable({ ...base, attempts: 2, updatedAt: secondsAgo(60) }, NOW)).toBe(true);
    });

    it('recovers a PROCESSING row only when its lease has expired', () => {
        const base = { status: WebhookInboxStatus.PROCESSING, attempts: 1 };
        expect(isInboxRecoverable({ ...base, leaseExpiresAt: secondsFromNow(30) }, NOW)).toBe(false);
        expect(isInboxRecoverable({ ...base, leaseExpiresAt: secondsAgo(1) }, NOW)).toBe(true);
        expect(isInboxRecoverable({ ...base, leaseExpiresAt: null }, NOW)).toBe(false);
    });

    it('never touches terminal rows', () => {
        for (const status of [
            WebhookInboxStatus.PROCESSED,
            WebhookInboxStatus.IGNORED,
            WebhookInboxStatus.EXHAUSTED,
        ]) {
            expect(
                isInboxRecoverable(
                    { status, attempts: 0, updatedAt: secondsAgo(99999), leaseExpiresAt: secondsAgo(99999) },
                    NOW,
                ),
            ).toBe(false);
        }
    });
});

describe('RazorpayWebhookService inbox durability (Tasks 12.4 and 11.2)', () => {
    const WEBHOOK_SECRET = 'platform-webhook-secret';
    const options = resolveRazorpayCommerceOptions({
        encryptionKey: 'primary-test-encryption-key-32bytes!',
        platformKeyId: 'rzp_test_platform123',
        platformKeySecret: 'platform-secret-xyz',
        platformWebhookSecret: WEBHOOK_SECRET,
    });

    function row(overrides: Partial<RazorpayWebhookInbox>): RazorpayWebhookInbox {
        return new RazorpayWebhookInbox({
            id: 'inbox-1',
            channelId: '1',
            channelToken: '__default_channel__',
            scope: 'platform',
            eventId: 'evt_1',
            eventType: 'payment.captured',
            status: WebhookInboxStatus.PENDING,
            attempts: 0,
            maxAttempts: 5,
            updatedAt: secondsAgo(600),
            payload: {
                event: 'payment.captured',
                payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
            },
            ...overrides,
        } as never);
    }

    function harness(opts?: {
        existing?: RazorpayWebhookInbox | null;
        enqueueFails?: boolean;
        recoverable?: RazorpayWebhookInbox[];
        claimAffected?: number;
        claimedRow?: RazorpayWebhookInbox;
    }) {
        const add = opts?.enqueueFails
            ? vi.fn().mockRejectedValue(new Error('redis down'))
            : vi.fn().mockResolvedValue({});
        const published: unknown[] = [];
        const qb = {
            update: vi.fn().mockReturnThis(),
            set: vi.fn().mockReturnThis(),
            where: vi.fn().mockReturnThis(),
            andWhere: vi.fn().mockReturnThis(),
            execute: vi.fn().mockResolvedValue({ affected: opts?.claimAffected ?? 1 }),
        };
        const saved: RazorpayWebhookInbox[] = [];
        const inboxRepo = {
            findOne: vi.fn().mockImplementation(async (arg: { where: Record<string, unknown> }) => {
                if ('eventId' in arg.where) return opts?.existing ?? null;
                return opts?.claimedRow ?? null;
            }),
            save: vi.fn().mockImplementation(async (r: RazorpayWebhookInbox) => {
                const withId = Object.assign(r, { id: 'inbox-new' });
                saved.push(withId);
                return withId;
            }),
            find: vi.fn().mockResolvedValue(opts?.recoverable ?? []),
            update: vi.fn().mockResolvedValue({ affected: 1 }),
            createQueryBuilder: vi.fn(() => qb),
        };
        const channelRepo = { findOne: vi.fn() };
        const connection = {
            rawConnection: {
                getRepository: vi.fn((entity: unknown) =>
                    entity === RazorpayWebhookInbox ? inboxRepo : channelRepo,
                ),
            },
        } as never;
        const addPaymentToOrder = vi.fn();

        const svc = new RazorpayWebhookService(
            connection,
            { getDefaultChannel: vi.fn().mockResolvedValue({ id: '1', token: '__default_channel__' }) } as never,
            { create: vi.fn().mockResolvedValue({ channelId: '1' }) } as never,
            { addPaymentToOrder } as never,
            { createQueue: vi.fn().mockResolvedValue({ add }) } as never,
            { publish: vi.fn((ev: unknown) => published.push(ev)) } as never,
            new CredentialCipherService(options),
            {
                getPlatformWebhookSecret: vi.fn().mockReturnValue(WEBHOOK_SECRET),
                getSellerWebhookSecretForChannel: vi.fn(),
            } as never,
            options,
        );
        return { svc, add, inboxRepo, qb, published, saved, addPaymentToOrder };
    }

    function signedBody(eventType = 'payment.captured') {
        const rawBody = Buffer.from(JSON.stringify({ event: eventType, payload: {} }));
        const signature = createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
        return { rawBody, signature };
    }

    function ingest(svc: RazorpayWebhookService, eventId = 'evt_1') {
        return svc.ingestWebhook({ scope: 'platform', eventId, ...signedBody() });
    }

    // ---- Postgres correctness of the claim ----------------------------------------------------

    it('12.4 quotes camelCase columns in the claim query (PostgreSQL folds unquoted identifiers)', async () => {
        const h = harness({ claimedRow: row({ status: WebhookInboxStatus.PROCESSING, attempts: 1 }) });
        await h.svc.onModuleInit();
        await h.svc.processInboxRow('inbox-1');

        const sql = h.qb.andWhere.mock.calls.map(c => String(c[0])).join(' ');
        expect(sql).toContain('"leaseExpiresAt" IS NOT NULL');
        expect(sql).toContain('"leaseExpiresAt" <= :now');
        expect(sql).not.toMatch(/[^"]leaseExpiresAt/);
    });

    // ---- ingest: enqueue and dedupe ----------------------------------------------------------

    it('12.4 saves the row and enqueues it on first delivery', async () => {
        const h = harness();
        await h.svc.onModuleInit();
        const res = await ingest(h.svc);
        expect(res).toMatchObject({ accepted: true, deduplicated: false, inboxId: 'inbox-new' });
        expect(h.inboxRepo.save).toHaveBeenCalledTimes(1);
        expect(h.add).toHaveBeenCalledWith({ inboxId: 'inbox-new' }, expect.anything());
    });

    it('12.4 a lost queue entry: the row is still saved and the webhook still succeeds when enqueue fails', async () => {
        const h = harness({ enqueueFails: true });
        await h.svc.onModuleInit();
        const res = await ingest(h.svc);
        expect(res.accepted).toBe(true);
        expect(h.inboxRepo.save).toHaveBeenCalledTimes(1);
        // The stranded PENDING row is later picked up by reconcileInbox (see below).
    });

    it('12.4 a duplicate delivery of a stranded PENDING row re-enqueues it', async () => {
        const h = harness({ existing: row({ status: WebhookInboxStatus.PENDING }) });
        await h.svc.onModuleInit();
        const res = await ingest(h.svc);
        expect(res).toMatchObject({ deduplicated: true, inboxId: 'inbox-1' });
        expect(h.inboxRepo.save).not.toHaveBeenCalled();
        expect(h.add).toHaveBeenCalledWith({ inboxId: 'inbox-1' }, expect.anything());
    });

    it('12.4 a duplicate delivery of a PROCESSING row with an expired lease re-enqueues it', async () => {
        const h = harness({
            existing: row({
                status: WebhookInboxStatus.PROCESSING,
                attempts: 1,
                leaseExpiresAt: secondsAgo(10),
            }),
        });
        await h.svc.onModuleInit();
        await ingest(h.svc);
        expect(h.add).toHaveBeenCalledTimes(1);
    });

    it('12.4 a duplicate delivery does not re-enqueue finished or actively leased rows', async () => {
        for (const existing of [
            row({ status: WebhookInboxStatus.PROCESSED }),
            row({ status: WebhookInboxStatus.IGNORED }),
            row({ status: WebhookInboxStatus.EXHAUSTED, attempts: 5 }),
            row({
                status: WebhookInboxStatus.PROCESSING,
                attempts: 1,
                leaseExpiresAt: new Date(Date.now() + 60_000),
            }),
        ]) {
            const h = harness({ existing });
            await h.svc.onModuleInit();
            const res = await ingest(h.svc);
            expect(res.deduplicated).toBe(true);
            expect(h.add).not.toHaveBeenCalled();
        }
    });

    // ---- failure handling --------------------------------------------------------------------

    it('12.4 a failed handler returns the row to PENDING with the error, for the recovery task to retry', async () => {
        const h = harness({
            claimedRow: row({ status: WebhookInboxStatus.PROCESSING, attempts: 2 }),
        });
        await h.svc.onModuleInit();
        // Make the payment path fail by removing the order mapping.
        (h.svc as unknown as { handlePaymentCapturedEvent: () => Promise<void> }).handlePaymentCapturedEvent =
            vi.fn().mockRejectedValue(new Error('provider unavailable'));

        await expect(h.svc.processInboxRow('inbox-1')).resolves.toBeUndefined();

        expect(h.inboxRepo.update).toHaveBeenCalledWith(
            { id: 'inbox-1' },
            expect.objectContaining({
                status: WebhookInboxStatus.PENDING,
                leaseExpiresAt: null,
                lastError: 'provider unavailable',
            }),
        );
        expect(h.published).toHaveLength(0);
    });

    it('12.4 the final failed attempt marks the row EXHAUSTED and emits the alert event', async () => {
        const h = harness({
            claimedRow: row({ status: WebhookInboxStatus.PROCESSING, attempts: 5, maxAttempts: 5 }),
        });
        await h.svc.onModuleInit();
        (h.svc as unknown as { handlePaymentCapturedEvent: () => Promise<void> }).handlePaymentCapturedEvent =
            vi.fn().mockRejectedValue(new Error('still failing'));

        await h.svc.processInboxRow('inbox-1');

        expect(h.inboxRepo.update).toHaveBeenCalledWith(
            { id: 'inbox-1' },
            expect.objectContaining({ status: WebhookInboxStatus.EXHAUSTED }),
        );
        expect(h.published).toHaveLength(1);
    });

    // ---- Task 11.2: reconcileInbox -----------------------------------------------------------

    it('11.2 re-enqueues a lost PENDING row once it is old enough', async () => {
        const h = harness({ recoverable: [row({ id: 'lost', updatedAt: secondsAgo(300) })] });
        await h.svc.onModuleInit();
        const res = await h.svc.reconcileInbox(NOW);
        expect(res).toEqual({ scanned: 1, reenqueued: 1, failed: 0 });
        expect(h.add).toHaveBeenCalledWith({ inboxId: 'lost' }, expect.anything());
    });

    it('11.2 leaves a fresh PENDING row alone: its queue entry may still be in flight', async () => {
        const h = harness({ recoverable: [row({ id: 'fresh', updatedAt: secondsAgo(5) })] });
        await h.svc.onModuleInit();
        const res = await h.svc.reconcileInbox(NOW);
        expect(res.reenqueued).toBe(0);
        expect(h.add).not.toHaveBeenCalled();
    });

    it('11.2 respects retry backoff for a PENDING row that already failed', async () => {
        const h = harness({
            recoverable: [
                row({ id: 'backing-off', attempts: 3, updatedAt: secondsAgo(100) }), // needs 120 s
                row({ id: 'due', attempts: 3, updatedAt: secondsAgo(130) }),
            ],
        });
        await h.svc.onModuleInit();
        const res = await h.svc.reconcileInbox(NOW);
        expect(res.reenqueued).toBe(1);
        expect(h.add).toHaveBeenCalledTimes(1);
        expect(h.add).toHaveBeenCalledWith({ inboxId: 'due' }, expect.anything());
    });

    it('11.2 crash mid-claim: an expired PROCESSING lease is re-enqueued, a live lease is not', async () => {
        const h = harness({
            recoverable: [
                row({
                    id: 'crashed',
                    status: WebhookInboxStatus.PROCESSING,
                    attempts: 1,
                    leaseExpiresAt: secondsAgo(30),
                }),
                row({
                    id: 'working',
                    status: WebhookInboxStatus.PROCESSING,
                    attempts: 1,
                    leaseExpiresAt: secondsFromNow(60),
                }),
            ],
        });
        await h.svc.onModuleInit();
        const res = await h.svc.reconcileInbox(NOW);
        expect(res.reenqueued).toBe(1);
        expect(h.add).toHaveBeenCalledWith({ inboxId: 'crashed' }, expect.anything());
    });

    it('11.2 a row that crashed on its last attempt is exhausted and alerts on the next claim', async () => {
        // The reclaim bumps attempts past maxAttempts, which routes to the EXHAUSTED branch.
        const h = harness({
            claimedRow: row({
                status: WebhookInboxStatus.PROCESSING,
                attempts: 6,
                maxAttempts: 5,
            }),
        });
        await h.svc.onModuleInit();
        await h.svc.processInboxRow('inbox-1');
        expect(h.inboxRepo.update).toHaveBeenCalledWith(
            { id: 'inbox-1' },
            expect.objectContaining({ status: WebhookInboxStatus.EXHAUSTED }),
        );
        expect(h.published).toHaveLength(1);
        expect(h.addPaymentToOrder).not.toHaveBeenCalled();
    });

    it('11.2 an enqueue failure for one row does not stop the rest of the batch', async () => {
        const h = harness({
            recoverable: [row({ id: 'a' }), row({ id: 'b' })],
        });
        await h.svc.onModuleInit();
        h.add.mockRejectedValueOnce(new Error('redis blip')).mockResolvedValue({});
        const res = await h.svc.reconcileInbox(NOW);
        expect(res).toEqual({ scanned: 2, reenqueued: 1, failed: 1 });
    });

    it('11.2 is a no-op when the queue is not ready yet', async () => {
        const h = harness({ recoverable: [row({ id: 'a' })] });
        // onModuleInit not called: no queue
        const res = await h.svc.reconcileInbox(NOW);
        expect(res.reenqueued).toBe(0);
        expect(res.failed).toBe(1);
    });

    it('11.2 the scheduled task is registered with overlap protection and delegates to reconcileInbox', async () => {
        expect(razorpayInboxRecoveryScheduledTask.id).toBe('razorpay-webhook-inbox-recovery');
        expect(razorpayInboxRecoveryScheduledTask.options.preventOverlap).toBe(true);
        const reconcileInbox = vi.fn().mockResolvedValue({ scanned: 0, reenqueued: 0, failed: 0 });
        await razorpayInboxRecoveryScheduledTask.options.execute({
            injector: { get: () => ({ reconcileInbox }) },
        } as never);
        expect(reconcileInbox).toHaveBeenCalledTimes(1);
    });
});
