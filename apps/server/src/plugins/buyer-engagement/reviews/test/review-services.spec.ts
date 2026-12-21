import { ForbiddenError, UserInputError } from '@vendure/core';
import { describe, expect, it, vi } from 'vitest';

import { ReviewApprovedEvent, ReviewSubmittedEvent } from '../../../../contracts';
import { resolveReviewsOptions, ReviewsPluginOptions } from '../reviews.options';
import { ProductReview } from '../entities/product-review.entity';
import { ProductReviewReport } from '../entities/product-review-report.entity';
import { ReviewAggregateChangedEvent } from '../events/review-aggregate-changed.event';
import { ReviewEligibilityReason as R, ReviewEvidenceKind, ReviewReportReason, ReviewState } from '../review.types';
import { REVIEW_SUBMISSION_CLOSED_CODE, ReviewSubmissionClosedError } from '../review-submission-gate';
import { ProductReviewService } from '../services/product-review.service';
import { ReviewModerationService } from '../services/review-moderation.service';
import { ctx, fakeConnection, fakeQb } from './fakes';

const CUSTOMER = { id: 5, firstName: 'Asha', lastName: 'Kulkarni' };
const VERDICT = {
    eligible: true,
    reasonCode: R.ELIGIBLE,
    evidenceKind: ReviewEvidenceKind.VERIFIED_PURCHASE,
    productId: 7,
    channelId: 2,
    orderLineId: 40,
    enquiryId: null,
};

function stored(over: Partial<ProductReview> = {}): ProductReview {
    return Object.assign(new ProductReview(), {
        id: 100, channelId: 2, productId: 7, customerId: 5, orderLineId: 40, serviceEnquiryId: null,
        evidenceKind: ReviewEvidenceKind.VERIFIED_PURCHASE, rating: 5, title: null, body: 'Good', authorDisplayName: 'Asha K.',
        state: ReviewState.APPROVED, platformDecisionLocked: false, moderatedAt: null, replyBody: null, repliedAt: null,
        repliedByAdministratorId: null, ...over,
    });
}

function buyerService(opts: {
    reviewRepo?: Record<string, unknown>;
    reportRepo?: Record<string, unknown>;
    verdict?: object;
    options?: ReviewsPluginOptions;
} = {}) {
    const reviewRepo = { save: vi.fn(async (r: ProductReview) => Object.assign(r, { id: 100 })), findOne: vi.fn(), ...opts.reviewRepo };
    const reportRepo = { createQueryBuilder: vi.fn(() => fakeQb()), ...opts.reportRepo };
    const connection = fakeConnection(new Map<unknown, unknown>([[ProductReview, reviewRepo], [ProductReviewReport, reportRepo]]));
    const eventBus = { publish: vi.fn(async () => undefined) };
    const eligibility = { evaluate: vi.fn(async () => opts.verdict ?? VERDICT), listTargets: vi.fn() };
    const audit = { record: vi.fn(async () => undefined) };
    const customers = { requireCustomer: vi.fn(async () => CUSTOMER) };
    const channels = { getDefaultChannel: vi.fn(async () => ({ id: 1 })) };
    const service = new ProductReviewService(
        connection, eventBus as any, channels as any, customers as any, eligibility as any, audit as any, resolveReviewsOptions({ submissionOpen: true, ...opts.options }),
    );
    return { service, reviewRepo, reportRepo, eventBus, eligibility, audit, customers, channels };
}
const published = (eventBus: { publish: ReturnType<typeof vi.fn> }, type: new (...a: any[]) => unknown) =>
    eventBus.publish.mock.calls.map(c => c[0]).filter(e => e instanceof type);

describe('submit', () => {
    it('takes product, channel and evidence only from the eligibility verdict, and the author from the session', async () => {
        const { service, reviewRepo, eligibility, audit, eventBus } = buyerService();
        const result = await service.submit(ctx(), { orderLineId: 40, rating: 5, title: ' Great ', body: 'Sturdy.' });
        const saved = reviewRepo.save.mock.calls[0][0] as ProductReview;
        expect(eligibility.evaluate).toHaveBeenCalledWith(expect.anything(), 5, { orderLineId: 40, enquiryId: undefined });
        expect(saved).toMatchObject({
            channelId: 2, productId: 7, customerId: 5, orderLineId: 40, serviceEnquiryId: null,
            evidenceKind: ReviewEvidenceKind.VERIFIED_PURCHASE, state: ReviewState.PENDING, authorDisplayName: 'Asha K.', title: 'Great',
        });
        // visible to the seller Channel and to the Default Channel (the operator), and no others
        expect((saved.channels as { id: number }[]).map(c => c.id).sort()).toEqual([1, 2]);
        expect(result.id).toBe(100);
        expect(audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'SUBMITTED', actorType: 'CUSTOMER', actorId: 5 }));
        const [event] = published(eventBus, ReviewSubmittedEvent) as ReviewSubmittedEvent[];
        expect(event.payload).toMatchObject({ version: 1, reviewId: 100, channelId: 2, productId: 7, orderLineId: 40, enquiryId: null, reason: 'CREATED' });
        expect(JSON.stringify(event.payload)).not.toMatch(/Sturdy|Asha/); // identifiers only
    });
    it('does not consult eligibility for invalid input', async () => {
        const { service, eligibility } = buyerService();
        await expect(service.submit(ctx(), { orderLineId: 40, rating: 9 })).rejects.toThrow(UserInputError);
        await expect(service.submit(ctx(), { orderLineId: 40, rating: 5, body: 'x'.repeat(4001) })).rejects.toThrow(UserInputError);
        expect(eligibility.evaluate).not.toHaveBeenCalled();
    });
    it('an ineligible target is refused with the reason code and nothing is saved', async () => {
        const { service, reviewRepo, eventBus } = buyerService({ verdict: { eligible: false, reasonCode: R.NOT_DELIVERED } });
        await expect(service.submit(ctx(), { orderLineId: 40, rating: 5 })).rejects.toThrow(/NOT_DELIVERED/);
        expect(reviewRepo.save).not.toHaveBeenCalled();
        expect(eventBus.publish).not.toHaveBeenCalled();
    });
    it('losing a race on the unique index becomes ALREADY_REVIEWED, not a server error', async () => {
        const conflict = Object.assign(new Error('duplicate key'), { driverError: { code: '23505' } });
        const { service, eventBus } = buyerService({ reviewRepo: { save: vi.fn(async () => { throw conflict; }) } });
        await expect(service.submit(ctx(), { orderLineId: 40, rating: 5 })).rejects.toThrow(/ALREADY_REVIEWED/);
        expect(eventBus.publish).not.toHaveBeenCalled();
    });
    it('any other database error is not disguised', async () => {
        const boom = new Error('connection lost');
        const { service } = buyerService({ reviewRepo: { save: vi.fn(async () => { throw boom; }) } });
        await expect(service.submit(ctx(), { orderLineId: 40, rating: 5 })).rejects.toBe(boom);
    });
});

describe('update and remove', () => {
    it('editing an approved review sends it back to moderation and refreshes the rating cache', async () => {
        const review = stored({ state: ReviewState.APPROVED, platformDecisionLocked: true });
        const { service, eventBus } = buyerService({ reviewRepo: { findOne: vi.fn(async () => review) } });
        const result = await service.update(ctx(), 100, { rating: 3, body: 'Changed' });
        expect(result).toMatchObject({ state: ReviewState.PENDING, rating: 3, body: 'Changed', platformDecisionLocked: false });
        expect(published(eventBus, ReviewAggregateChangedEvent)).toHaveLength(1);
        expect((published(eventBus, ReviewSubmittedEvent)[0] as ReviewSubmittedEvent).payload.reason).toBe('EDITED');
    });
    it('editing a pending review does not touch the rating cache', async () => {
        const { service, eventBus } = buyerService({ reviewRepo: { findOne: vi.fn(async () => stored({ state: ReviewState.PENDING })) } });
        await service.update(ctx(), 100, { body: 'x' });
        expect(published(eventBus, ReviewAggregateChangedEvent)).toHaveLength(0);
    });
    it('a rejected or reported review cannot be edited; a missing or foreign one is "not found"', async () => {
        for (const state of [ReviewState.REJECTED, ReviewState.REPORTED]) {
            const { service } = buyerService({ reviewRepo: { findOne: vi.fn(async () => stored({ state })) } });
            await expect(service.update(ctx(), 100, { body: 'x' })).rejects.toThrow(/can no longer be edited/);
        }
        const { service } = buyerService({ reviewRepo: { findOne: vi.fn(async () => null) } });
        await expect(service.update(ctx(), 100, { body: 'x' })).rejects.toThrow(/not found/i);
    });
    it('delete is idempotent and only ever matches the session customer', async () => {
        const del = vi.fn();
        const findOne = vi.fn(async () => null);
        const { service } = buyerService({ reviewRepo: { findOne, delete: del } });
        expect(await service.remove(ctx(), 100)).toBe(true);
        expect(findOne).toHaveBeenCalledWith({ where: { id: 100, customerId: 5 } });
        expect(del).not.toHaveBeenCalled();
    });
    it('deleting an approved review refreshes the rating cache', async () => {
        const { service, eventBus } = buyerService({ reviewRepo: { findOne: vi.fn(async () => stored()), delete: vi.fn() } });
        await service.remove(ctx(), 100);
        expect(published(eventBus, ReviewAggregateChangedEvent)).toHaveLength(1);
    });
});

describe('report', () => {
    function reporting(open: number, options?: ReviewsPluginOptions, review = stored({ customerId: 8 })) {
        const reviewQb = fakeQb({ getOne: review, execute: { affected: 1 } });
        const reportQb = fakeQb({ getCount: open });
        const t = buyerService({ options, reviewRepo: { createQueryBuilder: vi.fn(() => reviewQb) }, reportRepo: { createQueryBuilder: vi.fn(() => reportQb) } });
        return { ...t, reviewQb, reportQb };
    }
    it('reaching the threshold moves an approved review to REPORTED once (compare-and-set) and clears the cache', async () => {
        const t = reporting(1);
        expect(await t.service.report(ctx(), 100, ReviewReportReason.SPAM)).toBe(true);
        expect(t.reviewQb.calls.set[0][0]).toEqual({ state: ReviewState.REPORTED });
        expect(t.reviewQb.calls.where.some(([sql]) => /state = :state/.test(sql as string))).toBe(true);
        expect(t.audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'REPORTED', toState: ReviewState.REPORTED }));
        expect(published(t.eventBus, ReviewAggregateChangedEvent)).toHaveLength(1);
    });
    it('below a higher threshold the review stays approved', async () => {
        const t = reporting(1, { reportHideThreshold: 3 });
        await t.service.report(ctx(), 100, ReviewReportReason.SPAM);
        expect(t.reviewQb.calls.set).toBeUndefined();
        expect(published(t.eventBus, ReviewAggregateChangedEvent)).toHaveLength(0);
    });
    it('losing the compare-and-set (someone else already moved it) records nothing', async () => {
        const reviewQb = fakeQb({ getOne: stored({ customerId: 8 }), execute: { affected: 0 } });
        const t = buyerService({ reviewRepo: { createQueryBuilder: vi.fn(() => reviewQb) }, reportRepo: { createQueryBuilder: vi.fn(() => fakeQb({ getCount: 1 })) } });
        await t.service.report(ctx(), 100, ReviewReportReason.SPAM);
        expect(t.audit.record).not.toHaveBeenCalled();
    });
    it('an already hidden review stays hidden and is not transitioned again', async () => {
        const t = reporting(2, undefined, stored({ customerId: 8, state: ReviewState.REPORTED }));
        expect(await t.service.report(ctx(), 100, ReviewReportReason.SPAM)).toBe(true);
        expect(t.reviewQb.calls.set).toBeUndefined();
    });
    it('cannot report your own review, an invisible review, or with an unknown reason', async () => {
        await expect(reporting(1, undefined, stored({ customerId: 5 })).service.report(ctx(), 100, ReviewReportReason.SPAM)).rejects.toThrow(/own review/);
        const hidden = buyerService({ reviewRepo: { createQueryBuilder: vi.fn(() => fakeQb({ getOne: null })) } });
        await expect(hidden.service.report(ctx(), 100, ReviewReportReason.SPAM)).rejects.toThrow(/not found/i);
        await expect(reporting(1).service.report(ctx(), 100, 'BOGUS' as never)).rejects.toThrow(UserInputError);
    });
});

describe('submission gate closed (Task 13.6, DEC-074 item 3)', () => {
    const CLOSED = { submissionOpen: false };
    /** A gate-closed service whose every collaborator is a spy, so "no trace" can be asserted on all of them. */
    function closed(review: ProductReview | null = stored()) {
        const findOne = vi.fn(async () => review);
        const t = buyerService({
            options: CLOSED,
            reviewRepo: { findOne, delete: vi.fn(), update: vi.fn(), createQueryBuilder: vi.fn() },
        });
        return { ...t, findOne };
    }
    function expectNoTrace(t: ReturnType<typeof closed>) {
        expect(t.customers.requireCustomer).not.toHaveBeenCalled();
        expect(t.eligibility.evaluate).not.toHaveBeenCalled();
        expect(t.channels.getDefaultChannel).not.toHaveBeenCalled();
        expect(t.reviewRepo.save).not.toHaveBeenCalled();
        expect(t.reviewRepo.findOne).not.toHaveBeenCalled();
        expect((t.reviewRepo as any).delete).not.toHaveBeenCalled();
        expect((t.reviewRepo as any).update).not.toHaveBeenCalled();
        expect((t.reviewRepo as any).createQueryBuilder).not.toHaveBeenCalled();
        expect(t.audit.record).not.toHaveBeenCalled();
        expect(t.eventBus.publish).not.toHaveBeenCalled(); // covers ReviewSubmittedEvent and ReviewAggregateChangedEvent
    }

    it('submit is refused with the stable code and leaves no trace anywhere, even for invalid input', async () => {
        const t = closed();
        const error = await t.service.submit(ctx(), { orderLineId: 40, rating: 5, title: 'T', body: 'Body' }).catch(e => e);
        expect(error).toBeInstanceOf(ReviewSubmissionClosedError);
        expect(error.code).toBe(REVIEW_SUBMISSION_CLOSED_CODE);
        expect(error.extensions?.code).toBe('REVIEW_SUBMISSION_CLOSED');
        await expect(t.service.submit(ctx(), { orderLineId: 40, rating: 99, body: '' } as never)).rejects.toBeInstanceOf(ReviewSubmissionClosedError);
        expectNoTrace(t);
    });

    it('update is refused and the existing review is neither read nor modified', async () => {
        const review = stored({ state: ReviewState.APPROVED, rating: 5, body: 'Good' });
        const t = closed(review);
        const error = await t.service.update(ctx(), 100, { rating: 1, body: 'Changed' }).catch(e => e);
        expect(error).toBeInstanceOf(ReviewSubmissionClosedError);
        expect(error.code).toBe(REVIEW_SUBMISSION_CLOSED_CODE);
        expectNoTrace(t);
        expect(review).toMatchObject({ state: ReviewState.APPROVED, rating: 5, body: 'Good', moderatedAt: null, platformDecisionLocked: false });
    });

    it('the refusal names no review, customer or text', async () => {
        const error = await closed().service.submit(ctx(), { orderLineId: 40, rating: 5, body: 'My secret text' }).catch(e => e);
        expect(error.message).toBe('Reviews are not open for submission yet.');
        expect(JSON.stringify(error.variables)).toBe('{}');
    });

    it('delete still removes only the customer\'s own review, writes the DELETED audit row and refreshes the cache', async () => {
        const del = vi.fn();
        const t = buyerService({ options: CLOSED, reviewRepo: { findOne: vi.fn(async () => stored()), delete: del } });
        expect(await t.service.remove(ctx(), 100)).toBe(true);
        expect(t.reviewRepo.findOne).toHaveBeenCalledWith({ where: { id: 100, customerId: 5 } });
        expect(del).toHaveBeenCalledWith({ id: 100, customerId: 5 });
        expect(t.audit.record).toHaveBeenCalledTimes(1);
        expect(t.audit.record).toHaveBeenCalledWith(expect.anything(), { reviewId: 100, channelId: 2, action: 'DELETED', actorType: 'CUSTOMER', actorId: 5, fromState: ReviewState.APPROVED });
        expect(published(t.eventBus, ReviewAggregateChangedEvent)).toHaveLength(1);
    });

    it('delete of a review that is not the customer\'s removes nothing and records nothing', async () => {
        const del = vi.fn();
        const t = buyerService({ options: CLOSED, reviewRepo: { findOne: vi.fn(async () => null), delete: del } });
        expect(await t.service.remove(ctx(), 100)).toBe(true);
        expect(del).not.toHaveBeenCalled();
        expect(t.audit.record).not.toHaveBeenCalled();
    });

    it('report still hides an approved review at the default threshold, with its audit row and cache refresh', async () => {
        const reviewQb = fakeQb({ getOne: stored({ customerId: 8 }), execute: { affected: 1 } });
        const t = buyerService({ options: CLOSED, reviewRepo: { createQueryBuilder: vi.fn(() => reviewQb) }, reportRepo: { createQueryBuilder: vi.fn(() => fakeQb({ getCount: 1 })) } });
        expect(await t.service.report(ctx(), 100, ReviewReportReason.SPAM)).toBe(true);
        expect(reviewQb.calls.set[0][0]).toEqual({ state: ReviewState.REPORTED });
        expect(t.audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'REPORTED', toState: ReviewState.REPORTED }));
        expect(published(t.eventBus, ReviewAggregateChangedEvent)).toHaveLength(1);
    });

    it('report below a higher threshold leaves the review approved', async () => {
        const reviewQb = fakeQb({ getOne: stored({ customerId: 8 }), execute: { affected: 1 } });
        const t = buyerService({ options: { ...CLOSED, reportHideThreshold: 3 }, reviewRepo: { createQueryBuilder: vi.fn(() => reviewQb) }, reportRepo: { createQueryBuilder: vi.fn(() => fakeQb({ getCount: 1 })) } });
        await t.service.report(ctx(), 100, ReviewReportReason.SPAM);
        expect(reviewQb.calls.set).toBeUndefined();
        expect(published(t.eventBus, ReviewAggregateChangedEvent)).toHaveLength(0);
    });

    it('public reads and the customer\'s own list keep working', async () => {
        const approved = stored();
        const t = buyerService({ options: CLOSED, reviewRepo: { createQueryBuilder: vi.fn(() => fakeQb({ getCount: 1, getMany: [approved] })), findAndCount: vi.fn(async () => [[approved], 1]) } });
        expect(await t.service.listPublic(ctx(), { productId: 7 })).toEqual({ items: [approved], totalItems: 1 });
        expect(await t.service.listMine(ctx())).toEqual({ items: [approved], totalItems: 1 });
    });

    describe('eligibility response', () => {
        const eligible = { eligible: true, reasonCode: R.ELIGIBLE, evidenceKind: ReviewEvidenceKind.VERIFIED_PURCHASE, productId: 7, channelId: 2, orderLineId: 40, enquiryId: null };
        const already = { eligible: false, reasonCode: R.ALREADY_REVIEWED, evidenceKind: ReviewEvidenceKind.VERIFIED_PURCHASE, orderLineId: 41, enquiryId: null, existingReviewId: 100 };
        const notDelivered = { eligible: false, reasonCode: R.NOT_DELIVERED, orderLineId: 42, enquiryId: null };

        it('rewrites only targets that would have been eligible', async () => {
            const t = buyerService({ options: CLOSED });
            t.eligibility.listTargets.mockResolvedValue([eligible, already, notDelivered]);
            const result = await t.service.eligibilityForProduct(ctx(), 7);
            expect(result[0]).toMatchObject({ eligible: false, reasonCode: R.SUBMISSION_CLOSED, orderLineId: 40 });
            expect(result[0].evidenceKind).toBeUndefined();
            expect(result[0].productId).toBeUndefined();
            expect(result[0].channelId).toBeUndefined();
            expect(result[1]).toEqual(already);
            expect(result[2]).toEqual(notDelivered);
        });

        it('is untouched while submission is open', async () => {
            const t = buyerService();
            t.eligibility.listTargets.mockResolvedValue([eligible, already]);
            expect(await t.service.eligibilityForProduct(ctx(), 7)).toEqual([eligible, already]);
        });
    });

    it('with the gate open, submit and update behave as before (regression guard for the default helper)', async () => {
        const open = buyerService();
        await open.service.submit(ctx(), { orderLineId: 40, rating: 5, body: 'Fine' });
        expect(open.reviewRepo.save).toHaveBeenCalledTimes(1);
    });
});

describe('customer deletion', () => {
    function deletion(policy: 'ANONYMISE' | 'DELETE', reviews: ProductReview[]) {
        const update = vi.fn();
        const del = vi.fn();
        const t = buyerService({ options: { customerDeletionPolicy: policy }, reviewRepo: { find: vi.fn(async () => reviews), update, delete: del } });
        return { ...t, update, del };
    }
    const reviews = [stored({ id: 1, productId: 7, state: ReviewState.APPROVED }), stored({ id: 2, productId: 8, state: ReviewState.PENDING })];
    it('ANONYMISE keeps the review, drops the link and name, and leaves ratings alone', async () => {
        const t = deletion('ANONYMISE', reviews);
        expect(await t.service.handleCustomerDeleted(5)).toEqual([]);
        expect(t.update).toHaveBeenCalledTimes(2);
        expect(t.update).toHaveBeenCalledWith({ id: 1 }, { customerId: null, authorDisplayName: 'Verified buyer' });
        expect(t.del).not.toHaveBeenCalled();
        expect(t.audit.record).toHaveBeenCalledWith(null, expect.objectContaining({ action: 'ANONYMISED', actorType: 'SYSTEM' }));
    });
    it('DELETE removes the reviews and reports which Products\' public ratings changed', async () => {
        const t = deletion('DELETE', reviews);
        expect(await t.service.handleCustomerDeleted(5)).toEqual([7]); // only the approved one affects a rating
        expect(t.del).toHaveBeenCalledTimes(2);
        expect(t.update).not.toHaveBeenCalled();
    });
    it('does nothing for a customer with no reviews', async () => {
        const t = deletion('DELETE', []);
        expect(await t.service.handleCustomerDeleted(5)).toEqual([]);
        expect(t.audit.record).not.toHaveBeenCalled();
    });
});

describe('moderation', () => {
    function moderation(review: ProductReview | null, o: { defaultChannelId?: number; activeChannelId?: number; affected?: number } = {}) {
        const reviewQb = fakeQb({ getOne: review, execute: { affected: o.affected ?? 1 } });
        const reportQb = fakeQb({ getRawMany: [] });
        const reviewRepo = { createQueryBuilder: vi.fn(() => reviewQb), save: vi.fn(async (r: unknown) => r) };
        const connection = fakeConnection(new Map<unknown, unknown>([[ProductReview, reviewRepo], [ProductReviewReport, { createQueryBuilder: () => reportQb }]]));
        const eventBus = { publish: vi.fn(async () => undefined) };
        const audit = { record: vi.fn(async () => undefined) };
        const service = new ReviewModerationService(
            connection, eventBus as any, { getDefaultChannel: async () => ({ id: o.defaultChannelId ?? 1 }) } as any,
            { findOneByUserId: async () => ({ id: 77 }) } as any, audit as any, resolveReviewsOptions(),
        );
        return { service, reviewQb, eventBus, audit, reviewRepo, context: ctx(o.activeChannelId ?? 2) };
    }
    it('a review outside the active channel is "not found", never "forbidden"', async () => {
        const t = moderation(null);
        await expect(t.service.approve(t.context, 100)).rejects.toThrow(/not found/i);
        expect(t.reviewQb.calls.innerJoin[0]).toEqual(['review.channels', 'channel', 'channel.id = :channelId', { channelId: 2 }]);
    });
    it('rejecting needs a reason, checked before anything is read or written', () => {
        const t = moderation(stored({ state: ReviewState.PENDING }));
        expect(() => t.service.reject(t.context, 100, '   ')).toThrow(/reason is required/i);
        expect(t.reviewQb.calls.where).toBeUndefined();
    });
    it('a seller decision does not lock the review; an operator decision does', async () => {
        const seller = moderation(stored({ state: ReviewState.PENDING }), { activeChannelId: 2 });
        await seller.service.approve(seller.context, 100);
        expect(seller.reviewQb.calls.set[0][0]).toMatchObject({ state: ReviewState.APPROVED, platformDecisionLocked: false });
        const operator = moderation(stored({ state: ReviewState.PENDING }), { activeChannelId: 1 });
        await operator.service.approve(operator.context, 100);
        expect(operator.reviewQb.calls.set[0][0]).toMatchObject({ state: ReviewState.APPROVED, platformDecisionLocked: true });
    });
    it('a seller cannot change a review the operator decided on', async () => {
        const t = moderation(stored({ state: ReviewState.APPROVED, platformDecisionLocked: true }), { activeChannelId: 2 });
        await expect(t.service.reject(t.context, 100, 'nope')).rejects.toThrow(ForbiddenError);
        expect(t.reviewQb.calls.set).toBeUndefined();
    });
    it('the operator can still change a locked review', async () => {
        const t = moderation(stored({ state: ReviewState.APPROVED, platformDecisionLocked: true }), { activeChannelId: 1 });
        await t.service.reject(t.context, 100, 'violates policy');
        expect(t.reviewQb.calls.set[0][0]).toMatchObject({ state: ReviewState.REJECTED, platformDecisionLocked: true });
    });
    it('asking for the state it already has is a no-op: no write, no audit row, no event', async () => {
        const t = moderation(stored({ state: ReviewState.APPROVED }));
        await t.service.approve(t.context, 100);
        expect(t.reviewQb.calls.set).toBeUndefined();
        expect(t.audit.record).not.toHaveBeenCalled();
        expect(t.eventBus.publish).not.toHaveBeenCalled();
    });
    it('losing the compare-and-set to another moderator asks for a reload and records nothing', async () => {
        const t = moderation(stored({ state: ReviewState.PENDING }), { affected: 0 });
        await expect(t.service.approve(t.context, 100)).rejects.toThrow(/changed by someone else/);
        expect(t.audit.record).not.toHaveBeenCalled();
    });
    it('approving publishes the contract event and a cache refresh; approving from pending to rejected needs no cache refresh', async () => {
        const approve = moderation(stored({ state: ReviewState.PENDING }));
        await approve.service.approve(approve.context, 100);
        const events = approve.eventBus.publish.mock.calls.map((c: any[]) => c[0]);
        expect(events.some((e: unknown) => e instanceof ReviewApprovedEvent)).toBe(true);
        expect(events.some((e: unknown) => e instanceof ReviewAggregateChangedEvent)).toBe(true);
        expect(approve.audit.record).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'MODERATED', actorType: 'ADMINISTRATOR', actorId: 77, fromState: 'PENDING', toState: 'APPROVED' }));

        const reject = moderation(stored({ state: ReviewState.PENDING }));
        await reject.service.reject(reject.context, 100, 'spam');
        expect(reject.eventBus.publish.mock.calls.some((c: any[]) => c[0] instanceof ReviewAggregateChangedEvent)).toBe(false);
    });
    it('a reply needs an approved review, but removing one is always allowed', async () => {
        const pending = moderation(stored({ state: ReviewState.PENDING }));
        await expect(pending.service.setReply(pending.context, 100, 'Thanks')).rejects.toThrow(/approved review/);
        const cleared = moderation(stored({ state: ReviewState.REJECTED, replyBody: 'old', repliedAt: new Date() }));
        await cleared.service.setReply(cleared.context, 100, '  ');
        expect(cleared.reviewRepo.save).toHaveBeenCalledWith(expect.objectContaining({ replyBody: null, repliedAt: null, repliedByAdministratorId: null }));
    });
    it('a reply is attributed to the administrator and capped in length', async () => {
        const t = moderation(stored({ state: ReviewState.APPROVED }));
        await t.service.setReply(t.context, 100, ' Thank you! ');
        expect(t.reviewRepo.save).toHaveBeenCalledWith(expect.objectContaining({ replyBody: 'Thank you!', repliedByAdministratorId: 77 }));
        await expect(t.service.setReply(t.context, 100, 'x'.repeat(2001))).rejects.toThrow(UserInputError);
    });
});
