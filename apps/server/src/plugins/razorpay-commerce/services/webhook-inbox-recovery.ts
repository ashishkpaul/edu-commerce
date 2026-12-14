import { WebhookInboxStatus } from '../types';

/** First retry waits this long; every further failed attempt doubles it. */
export const INBOX_RETRY_BASE_SECONDS = 30;
/** Upper bound of the retry backoff. */
export const INBOX_RETRY_MAX_SECONDS = 60 * 60;
/**
 * The recovery task ignores PENDING rows younger than this, so it does not double-enqueue a row
 * whose original queue entry is still in flight. Double enqueue is harmless (the claim is atomic),
 * this only avoids needless work.
 */
export const INBOX_RECOVERY_MIN_AGE_SECONDS = 60;
/** Rows handled per recovery run. */
export const INBOX_RECOVERY_BATCH_SIZE = 100;

/**
 * Seconds to wait before a row that has already been attempted `attempts` times is tried again.
 * 0 attempts: no wait. Then 30 s, 60 s, 120 s ... capped at one hour.
 */
export function inboxRetryDelaySeconds(attempts: number): number {
    if (!Number.isFinite(attempts) || attempts <= 0) {
        return 0;
    }
    const exponent = Math.min(Math.floor(attempts) - 1, 30);
    return Math.min(INBOX_RETRY_MAX_SECONDS, INBOX_RETRY_BASE_SECONDS * 2 ** exponent);
}

export interface InboxRecoveryCandidate {
    status: WebhookInboxStatus | string;
    attempts: number;
    updatedAt?: Date | null;
    leaseExpiresAt?: Date | null;
}

/**
 * Whether an inbox row is stuck and should be put on the queue again:
 *  - PENDING, once its retry backoff (and `minAgeSeconds`) has elapsed since the last update.
 *    This covers a lost queue entry, a crash between saving the row and enqueueing it, and a
 *    handler failure that left the row waiting for a retry.
 *  - PROCESSING with an expired lease: the worker died mid-claim. The next claim either retries
 *    the row or, when attempts are used up, marks it EXHAUSTED and emits the alert event.
 * Everything else (PROCESSED, IGNORED, EXHAUSTED, a live lease) is left alone.
 */
export function isInboxRecoverable(
    row: InboxRecoveryCandidate,
    now: Date,
    minAgeSeconds = 0,
): boolean {
    if (row.status === WebhookInboxStatus.PENDING) {
        const waitSeconds = Math.max(minAgeSeconds, inboxRetryDelaySeconds(row.attempts));
        const lastTouched = row.updatedAt ? row.updatedAt.getTime() : 0;
        return now.getTime() - lastTouched >= waitSeconds * 1000;
    }
    if (row.status === WebhookInboxStatus.PROCESSING) {
        return !!row.leaseExpiresAt && row.leaseExpiresAt.getTime() <= now.getTime();
    }
    return false;
}
