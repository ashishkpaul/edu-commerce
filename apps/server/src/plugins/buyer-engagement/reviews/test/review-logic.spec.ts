import { UserInputError } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { resolveReviewsOptions } from '../reviews.options';
import { resolvePage } from '../paging';
import { canTransition, isEditableByAuthor, isPublic } from '../review-state-machine';
import { displayNameFor, verificationLabelFor } from '../review-labels';
import { assertRating, cleanText } from '../review-text';
import { summarise } from '../services/review-aggregate.service';
import { DeliveryEvidenceLevel, ReviewEvidenceKind, ReviewState } from '../review.types';
import { resolveSellerChannelId } from '../eligibility/seller-channel';

describe('review state machine (PLUGIN-ROADMAP R4)', () => {
    const allowed: [ReviewState, ReviewState][] = [
        [ReviewState.PENDING, ReviewState.APPROVED],
        [ReviewState.PENDING, ReviewState.REJECTED],
        [ReviewState.APPROVED, ReviewState.REJECTED],
        [ReviewState.APPROVED, ReviewState.REPORTED],
        [ReviewState.REPORTED, ReviewState.APPROVED],
        [ReviewState.REPORTED, ReviewState.REJECTED],
        [ReviewState.REJECTED, ReviewState.APPROVED],
    ];
    it('allows exactly the documented moves and nothing else', () => {
        const states = Object.values(ReviewState);
        for (const from of states) {
            for (const to of states) {
                const expected = allowed.some(([a, b]) => a === from && b === to);
                expect(canTransition(from, to), `${from} -> ${to}`).toBe(expected);
            }
        }
    });
    it('a pending review cannot be reported: only what the public can see can be reported', () => {
        expect(canTransition(ReviewState.PENDING, ReviewState.REPORTED)).toBe(false);
    });
    it('only an approved review is public', () => {
        expect(Object.values(ReviewState).filter(isPublic)).toEqual([ReviewState.APPROVED]);
    });
    it('an author can edit pending and approved reviews only', () => {
        expect(Object.values(ReviewState).filter(isEditableByAuthor).sort()).toEqual(
            [ReviewState.APPROVED, ReviewState.PENDING].sort(),
        );
    });
});

describe('review options', () => {
    it('submission is closed by default and only the literal true opens it', () => {
        expect(resolveReviewsOptions().submissionOpen).toBe(false);
        expect(resolveReviewsOptions({}).submissionOpen).toBe(false);
        expect(resolveReviewsOptions({ submissionOpen: true }).submissionOpen).toBe(true);
        for (const bad of ['true', 'TRUE', 1, 'yes', null, undefined, {}, []]) {
            expect(resolveReviewsOptions({ submissionOpen: bad as never }).submissionOpen).toBe(false);
        }
        expect(resolveReviewsOptions().warnWhenSubmissionOpen).toBe(false);
        expect(resolveReviewsOptions({ warnWhenSubmissionOpen: true }).warnWhenSubmissionOpen).toBe(true);
    });
    it('defaults to goods only, anonymise, threshold 1', () => {
        const o = resolveReviewsOptions();
        expect(o.fulfillmentBackedClassifications).toEqual(['PHYSICAL_GOODS']);
        expect(o.customerDeletionPolicy).toBe('ANONYMISE');
        expect(o.reportHideThreshold).toBe(1);
        expect(o.minimumAttendedSeconds).toBe(600);
        expect(o.providerMinimumEvidence).toBe(DeliveryEvidenceLevel.CARRIER_REPORTED);
        expect(o.minimumEvidenceByHandler).toEqual({
            'manual-fulfillment': DeliveryEvidenceLevel.SELLER_REPORTED,
            'local-hub': DeliveryEvidenceLevel.VERIFIED_HANDOVER,
        });
    });
    it('an empty or invalid classification list falls back to goods only (a bad env value cannot open more)', () => {
        expect(resolveReviewsOptions({ fulfillmentBackedClassifications: [] }).fulfillmentBackedClassifications).toEqual(['PHYSICAL_GOODS']);
        expect(
            resolveReviewsOptions({ fulfillmentBackedClassifications: ['NOPE', 'POSTPAID_SERVICE'] as never }).fulfillmentBackedClassifications,
        ).toEqual(['PHYSICAL_GOODS']);
        expect(
            resolveReviewsOptions({ fulfillmentBackedClassifications: ['PHYSICAL_GOODS', 'DIGITAL_DOWNLOAD'] }).fulfillmentBackedClassifications,
        ).toEqual(['PHYSICAL_GOODS', 'DIGITAL_DOWNLOAD']);
        // PREPAID_SERVICE is attendance-based (DEC-076) and cannot be switched to the delivery path.
        expect(
            resolveReviewsOptions({ fulfillmentBackedClassifications: ['PREPAID_SERVICE'] as never }).fulfillmentBackedClassifications,
        ).toEqual(['PHYSICAL_GOODS']);
    });
    it('ADMIN_OVERRIDE can never be configured as an accepted minimum', () => {
        const o = resolveReviewsOptions({
            providerMinimumEvidence: DeliveryEvidenceLevel.ADMIN_OVERRIDE,
            minimumEvidenceByHandler: { x: DeliveryEvidenceLevel.ADMIN_OVERRIDE, 'manual-fulfillment': 'BOGUS' as never },
        });
        expect(o.providerMinimumEvidence).toBe(DeliveryEvidenceLevel.CARRIER_REPORTED);
        expect(o.minimumEvidenceByHandler.x).toBeUndefined();
        expect(o.minimumEvidenceByHandler['manual-fulfillment']).toBe(DeliveryEvidenceLevel.SELLER_REPORTED);
    });
    it('invalid numbers and policies fall back to the defaults', () => {
        const o = resolveReviewsOptions({ reportHideThreshold: Number.NaN, maxBodyLength: -1, customerDeletionPolicy: 'bogus' as never });
        expect(o.reportHideThreshold).toBe(1);
        expect(o.maxBodyLength).toBe(4000);
        expect(o.customerDeletionPolicy).toBe('ANONYMISE');
        expect(resolveReviewsOptions({ customerDeletionPolicy: 'DELETE' }).customerDeletionPolicy).toBe('DELETE');
    });
    it('the default page size never exceeds the maximum', () => {
        expect(resolveReviewsOptions({ defaultPageSize: 100, maxPageSize: 30 }).defaultPageSize).toBe(30);
    });
});

describe('input cleaning', () => {
    it('trims, normalises line endings and strips control characters', () => {
        expect(cleanText('  hello\r\nworld\u0000\u0007  ', 100, 'text')).toBe('hello\nworld');
    });
    it('empty or whitespace-only input becomes null', () => {
        expect(cleanText('   ', 10, 'text')).toBeNull();
        expect(cleanText(null, 10, 'text')).toBeNull();
        expect(cleanText(undefined, 10, 'text')).toBeNull();
    });
    it('rejects text over the limit', () => {
        expect(() => cleanText('x'.repeat(11), 10, 'title')).toThrow(UserInputError);
        expect(cleanText('x'.repeat(10), 10, 'title')).toHaveLength(10);
    });
    it('does not alter markup: reviews are plain text and the storefront must escape', () => {
        expect(cleanText('<script>alert(1)</script>', 100, 'text')).toBe('<script>alert(1)</script>');
    });
    it('accepts ratings 1 to 5 only, as whole numbers', () => {
        for (const ok of [1, 2, 3, 4, 5]) expect(assertRating(ok)).toBe(ok);
        for (const bad of [0, 6, -1, 3.5, Number.NaN, '5', null, undefined]) {
            expect(() => assertRating(bad), String(bad)).toThrow(UserInputError);
        }
    });
});

describe('labels and display names', () => {
    it('a postpaid review is never labelled "Verified Purchase" (ADR-004)', () => {
        expect(verificationLabelFor(ReviewEvidenceKind.VERIFIED_PURCHASE)).toBe('Verified Purchase');
        const postpaid = verificationLabelFor(ReviewEvidenceKind.BUYER_CONFIRMED_POSTPAID);
        expect(postpaid).toBe('Buyer-confirmed service completion — payment not verified by Saa9vi');
        expect(postpaid).not.toMatch(/verified purchase/i);
    });
    it('shows first name and last initial only', () => {
        expect(displayNameFor('Asha', 'Kulkarni')).toBe('Asha K.');
        expect(displayNameFor('asha', 'kulkarni')).toBe('asha K.');
        expect(displayNameFor('Asha', '')).toBe('Asha');
        expect(displayNameFor('', 'Kulkarni')).toBe('Verified buyer');
        expect(displayNameFor(null, null, 'Anonymous')).toBe('Anonymous');
    });
});

describe('paging', () => {
    it('clamps to the maximum and falls back on bad values', () => {
        expect(resolvePage({ skip: 5, take: 500 }, 10, 50)).toEqual({ skip: 5, take: 50 });
        expect(resolvePage({ skip: -3, take: 0 }, 10, 50)).toEqual({ skip: 0, take: 10 });
        expect(resolvePage(undefined, 10, 50)).toEqual({ skip: 0, take: 10 });
        expect(resolvePage({ take: Number.NaN }, 10, 50)).toEqual({ skip: 0, take: 10 });
    });
});

describe('rating summary (R5)', () => {
    it('is empty with no reviews', () => {
        expect(summarise([])).toEqual({
            reviewCount: 0,
            averageRating: null,
            ratingDistribution: [1, 2, 3, 4, 5].map(rating => ({ rating, count: 0 })),
        });
    });
    it('averages to two decimals and always returns five buckets', () => {
        const s = summarise([
            { rating: 5, count: 2 },
            { rating: 4, count: 1 },
        ]);
        expect(s.reviewCount).toBe(3);
        expect(s.averageRating).toBe(4.67);
        expect(s.ratingDistribution).toHaveLength(5);
        expect(s.ratingDistribution[4]).toEqual({ rating: 5, count: 2 });
    });
});

describe('seller channel derivation (R3)', () => {
    const def = { id: 1, code: '__default_channel__', sellerId: undefined };
    it('picks the single non-default channel that has a seller', () => {
        expect(resolveSellerChannelId([def, { id: 7, code: 'a', sellerId: 3 }])).toBe(7);
    });
    it('fails closed when there is none, or more than one', () => {
        expect(resolveSellerChannelId([def])).toBeUndefined();
        expect(resolveSellerChannelId([{ id: 7, code: 'a', sellerId: undefined }])).toBeUndefined();
        expect(resolveSellerChannelId([def, { id: 7, code: 'a', sellerId: 3 }, { id: 8, code: 'b', sellerId: 4 }])).toBeUndefined();
    });
});

describe('attendance option', () => {
    it('keeps a valid minimum and ignores a bad one', () => {
        expect(resolveReviewsOptions({ minimumAttendedSeconds: 120 }).minimumAttendedSeconds).toBe(120);
        expect(resolveReviewsOptions({ minimumAttendedSeconds: Number.NaN }).minimumAttendedSeconds).toBe(600);
        expect(resolveReviewsOptions({ minimumAttendedSeconds: -5 }).minimumAttendedSeconds).toBe(600);
        expect(resolveReviewsOptions({ minimumAttendedSeconds: 1.5 }).minimumAttendedSeconds).toBe(600);
    });
});
