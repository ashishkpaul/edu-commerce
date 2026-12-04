import { Injectable } from '@nestjs/common';
import { UserInputError } from '@vendure/core';

import { MarketplaceRateLimitRule } from '../seller-marketplace.options';

interface BucketState {
    timestamps: number[];
}

/**
 * Per-action sliding-window rate limiter protecting public registration, OTP,
 * enquiry submission, and buyer confirmation endpoints.
 * Complements GraphQL HardenPlugin rather than replacing it (ADR-DRAFT-002).
 */
@Injectable()
export class MarketplaceRateLimitGuard {
    private readonly buckets = new Map<string, BucketState>();
    private readonly maxTrackedBuckets = 10_000;

    assertAllowed(
        action: string,
        key: string,
        rule: MarketplaceRateLimitRule,
        now = Date.now(),
    ): void {
        const normalizedKey = `${action}:${key.trim().toLowerCase()}`;
        const cutoff = now - rule.windowMs;
        const existing = this.buckets.get(normalizedKey);
        const recent = existing ? existing.timestamps.filter(ts => ts > cutoff) : [];

        if (recent.length >= rule.maxAttempts) {
            throw new UserInputError(
                `Rate limit exceeded for ${action}. Please try again later.`,
            );
        }

        recent.push(now);
        this.buckets.set(normalizedKey, { timestamps: recent });

        if (this.buckets.size > this.maxTrackedBuckets) {
            this.pruneStaleBuckets(now, rule.windowMs);
        }
    }

    resetForTesting(): void {
        this.buckets.clear();
    }

    private pruneStaleBuckets(now: number, maxAgeMs: number): void {
        const cutoff = now - maxAgeMs;
        for (const [bucketKey, state] of this.buckets.entries()) {
            const latest = state.timestamps[state.timestamps.length - 1];
            if (!latest || latest <= cutoff) {
                this.buckets.delete(bucketKey);
            }
        }
    }
}
