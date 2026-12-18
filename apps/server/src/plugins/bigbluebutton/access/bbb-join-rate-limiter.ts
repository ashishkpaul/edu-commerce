import { Injectable } from '@nestjs/common';
import { UserInputError } from '@vendure/core';

/**
 * Small sliding-window limiter for the public join calls. The invite token has 256 bits, so guessing one is not
 * realistic; this keeps a script from hammering the database. It is per process: a second server has its own
 * window, which is acceptable for this purpose (the seller plugin's limiter has the same shape).
 */
@Injectable()
export class BbbJoinRateLimiter {
    private readonly buckets = new Map<string, number[]>();
    private static readonly MAX_BUCKETS = 10_000;

    assertAllowed(key: string, maxAttempts: number, windowMs: number, now = Date.now()): void {
        const cutoff = now - windowMs;
        const recent = (this.buckets.get(key) ?? []).filter(t => t > cutoff);
        if (recent.length >= maxAttempts) {
            throw new UserInputError('Too many attempts. Please wait a few minutes and try again.');
        }
        recent.push(now);
        this.buckets.set(key, recent);
        if (this.buckets.size > BbbJoinRateLimiter.MAX_BUCKETS) {
            for (const [bucket, times] of this.buckets) {
                if (!times.length || times[times.length - 1] <= cutoff) this.buckets.delete(bucket);
            }
        }
    }
}
