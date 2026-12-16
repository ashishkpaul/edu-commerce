import { FulfillmentLine, OrderLine, Payment, Product } from '@vendure/core';
import { vi } from 'vitest';
import { describe, expect, it } from 'vitest';

import { resolveReviewsOptions, ReviewsPluginOptions } from '../reviews.options';
import { OrderLineEligibilityStrategy } from '../eligibility/order-line-eligibility.strategy';
import { PostpaidEligibilityStrategy, SERVICE_ENQUIRY_ENTITY } from '../eligibility/postpaid-eligibility.strategy';
import { DeliveryEvidenceLevel as L, ReviewEligibilityReason as R, ReviewEvidenceKind } from '../review.types';
import { ctx, fakeConnection, fakeQb } from './fakes';

const DEFAULT = { id: 1, code: '__default_channel__', sellerId: undefined };
const SELLER = { id: 2, code: 'seller-a', sellerId: 3 };

function makeLine(over: { order?: object; quantity?: number; product?: object } = {}) {
    return {
        id: 40,
        quantity: over.quantity ?? 1,
        order: { id: 10, customerId: 5, type: 'Seller', active: false, orderPlacedAt: new Date(), state: 'PaymentSettled', aggregateOrderId: 9, ...over.order },
        productVariant: {
            product: { id: 7, deletedAt: null, customFields: { serviceClassification: 'PHYSICAL_GOODS' }, channels: [DEFAULT, SELLER], ...over.product },
        },
    };
}
const delivered = (quantity: number, handlerCode = 'manual-fulfillment', customFields?: unknown) => ({
    quantity,
    fulfillment: { handlerCode, state: 'Delivered', customFields },
});

function goods(opts: { line?: unknown; settled?: number; fulfillmentLines?: unknown[]; options?: ReviewsPluginOptions; refunded?: boolean; attendedSeconds?: number } = {}) {
    const repos = new Map<unknown, unknown>([
        [OrderLine, { findOne: async () => ('line' in opts ? opts.line : makeLine()) }],
        [Payment, { createQueryBuilder: () => fakeQb({ getCount: opts.settled ?? 1 }) }],
        [FulfillmentLine, { createQueryBuilder: () => fakeQb({ getMany: opts.fulfillmentLines ?? [delivered(1)] }) }],
    ]);
    const refunds = { isFullyRefunded: vi.fn(async () => opts.refunded ?? false) };
    const attendance = { attendedSeconds: vi.fn(async () => opts.attendedSeconds ?? 0) };
    return new OrderLineEligibilityStrategy(fakeConnection(repos), refunds as any, attendance as any, resolveReviewsOptions(opts.options));
}
const run = (s: OrderLineEligibilityStrategy, customerId = 5) => s.evaluate(ctx(), customerId, 40);

describe('goods eligibility: the happy path', () => {
    it('settled payment + full quantity Delivered by the manual lane -> verified purchase in the seller channel', async () => {
        const r = await run(goods());
        expect(r).toMatchObject({
            eligible: true,
            reasonCode: R.ELIGIBLE,
            evidenceKind: ReviewEvidenceKind.VERIFIED_PURCHASE,
            productId: 7,
            channelId: 2,
            orderLineId: 40,
            enquiryId: null,
        });
    });
    it('a Regular order on a seller storefront is also reviewable', async () => {
        expect((await run(goods({ line: makeLine({ order: { type: 'Regular', aggregateOrderId: undefined } }) }))).eligible).toBe(true);
    });
    it('several Delivered fulfillments add up to the full quantity', async () => {
        expect((await run(goods({ line: makeLine({ quantity: 3 }), fulfillmentLines: [delivered(1), delivered(2)] }))).eligible).toBe(true);
    });
});

describe('goods eligibility: ownership and order checks', () => {
    it('not found, or another customer\'s line, are indistinguishable (no id probing)', async () => {
        expect((await run(goods({ line: null }))).reasonCode).toBe(R.TARGET_NOT_FOUND);
        expect((await run(goods(), 999)).reasonCode).toBe(R.TARGET_NOT_FOUND);
    });
    it('the buyer\'s aggregate Order has no fulfillments: its lines are not the target', async () => {
        expect((await run(goods({ line: makeLine({ order: { type: 'Aggregate' } }) }))).reasonCode).toBe(R.AGGREGATE_ORDER_LINE);
    });
    it('an active cart or an unplaced order is not reviewable', async () => {
        expect((await run(goods({ line: makeLine({ order: { active: true } }) }))).reasonCode).toBe(R.ORDER_NOT_PLACED);
        expect((await run(goods({ line: makeLine({ order: { orderPlacedAt: undefined } }) }))).reasonCode).toBe(R.ORDER_NOT_PLACED);
    });
    it('a cancelled order or a fully cancelled line is not reviewable', async () => {
        expect((await run(goods({ line: makeLine({ order: { state: 'Cancelled' } }) }))).reasonCode).toBe(R.ORDER_CANCELLED);
        expect((await run(goods({ line: makeLine({ quantity: 0 }) }))).reasonCode).toBe(R.LINE_CANCELLED);
    });
    it('a deleted product is not reviewable', async () => {
        expect((await run(goods({ line: makeLine({ product: { deletedAt: new Date() } }) }))).reasonCode).toBe(R.PRODUCT_NOT_AVAILABLE);
    });
    it('an unpaid order is not reviewable even if somebody marked it Delivered', async () => {
        expect((await run(goods({ settled: 0 }))).reasonCode).toBe(R.PAYMENT_NOT_SETTLED);
    });
});

describe('goods eligibility: delivery evidence (ADR-017 section 5)', () => {
    it('nothing Delivered (not fulfilled, or only Shipped) -> NOT_DELIVERED', async () => {
        // The query already filters on state = Delivered, so a Shipped-only line returns no rows.
        expect((await run(goods({ fulfillmentLines: [] }))).reasonCode).toBe(R.NOT_DELIVERED);
    });
    it('part of the quantity delivered -> PARTIALLY_DELIVERED', async () => {
        expect((await run(goods({ line: makeLine({ quantity: 2 }), fulfillmentLines: [delivered(1)] }))).reasonCode).toBe(R.PARTIALLY_DELIVERED);
    });
    it('an unknown handler with no evidence record fails closed', async () => {
        expect((await run(goods({ fulfillmentLines: [delivered(1, 'some-courier')] }))).reasonCode).toBe(R.DELIVERY_EVIDENCE_INSUFFICIENT);
    });
    it('a provider lane needs CARRIER_REPORTED by default', async () => {
        const seller = { deliveryEvidence: { level: L.SELLER_REPORTED } };
        const carrier = { deliveryEvidence: { level: L.CARRIER_REPORTED } };
        expect((await run(goods({ fulfillmentLines: [delivered(1, 'some-courier', seller)] }))).reasonCode).toBe(R.DELIVERY_EVIDENCE_INSUFFICIENT);
        expect((await run(goods({ fulfillmentLines: [delivered(1, 'some-courier', carrier)] }))).eligible).toBe(true);
    });
    it('the local hub needs VERIFIED_HANDOVER (DEC-057)', async () => {
        const carrier = { deliveryEvidence: { level: L.CARRIER_REPORTED } };
        const handover = { deliveryEvidence: { level: L.VERIFIED_HANDOVER } };
        expect((await run(goods({ fulfillmentLines: [delivered(1, 'local-hub', carrier)] }))).reasonCode).toBe(R.DELIVERY_EVIDENCE_INSUFFICIENT);
        expect((await run(goods({ fulfillmentLines: [delivered(1, 'local-hub', handover)] }))).eligible).toBe(true);
    });
    it('ADMIN_OVERRIDE is never evidence, on any lane', async () => {
        const override = { deliveryEvidence: { level: L.ADMIN_OVERRIDE } };
        expect((await run(goods({ fulfillmentLines: [delivered(1, 'manual-fulfillment', override)] }))).reasonCode).toBe(R.DELIVERY_EVIDENCE_INSUFFICIENT);
        expect((await run(goods({ fulfillmentLines: [delivered(1, 'some-courier', override)] }))).reasonCode).toBe(R.DELIVERY_EVIDENCE_INSUFFICIENT);
    });
    it('evidence may be stored as a JSON string; garbage counts as no evidence', async () => {
        const asString = { deliveryEvidence: JSON.stringify({ level: L.CARRIER_REPORTED }) };
        expect((await run(goods({ fulfillmentLines: [delivered(1, 'some-courier', asString)] }))).eligible).toBe(true);
        for (const bad of ['{not json', JSON.stringify({ level: 'MADE_UP' }), JSON.stringify({}), 42]) {
            expect((await run(goods({ fulfillmentLines: [delivered(1, 'some-courier', { deliveryEvidence: bad })] }))).eligible, String(bad)).toBe(false);
        }
    });
    it('raising the manual-lane minimum is honoured', async () => {
        const options = { minimumEvidenceByHandler: { 'manual-fulfillment': L.CARRIER_REPORTED } };
        expect((await run(goods({ options }))).reasonCode).toBe(R.DELIVERY_EVIDENCE_INSUFFICIENT);
    });
    it('when evidence is too low for some of the quantity, only the covered part counts', async () => {
        const low = { deliveryEvidence: { level: L.SELLER_REPORTED } };
        const r = await run(goods({ line: makeLine({ quantity: 2 }), fulfillmentLines: [delivered(1), delivered(1, 'some-courier', low)] }));
        expect(r.reasonCode).toBe(R.DELIVERY_EVIDENCE_INSUFFICIENT);
    });
});

describe('goods eligibility: classification and channel (ADR-004 open gate)', () => {
    const withClass = (serviceClassification?: string) => makeLine({ product: { customFields: serviceClassification ? { serviceClassification } : {} } });
    it('downloads and postpaid services are not reviewable through a delivered line by default', async () => {
        expect((await run(goods({ line: withClass('DIGITAL_DOWNLOAD') }))).reasonCode).toBe(R.CLASSIFICATION_NOT_REVIEWABLE);
        expect((await run(goods({ line: withClass('POSTPAID_SERVICE') }))).reasonCode).toBe(R.CLASSIFICATION_NOT_REVIEWABLE);
    });
    it('the operator can switch downloads on once their rule is decided', async () => {
        const options = { fulfillmentBackedClassifications: ['PHYSICAL_GOODS' as const, 'DIGITAL_DOWNLOAD' as const] };
        expect((await run(goods({ line: withClass('DIGITAL_DOWNLOAD'), options }))).eligible).toBe(true);
    });
    it('POSTPAID_SERVICE can never go through the fulfillment path, even if listed', async () => {
        const options = { fulfillmentBackedClassifications: ['POSTPAID_SERVICE'] as never };
        expect((await run(goods({ line: withClass('POSTPAID_SERVICE'), options }))).reasonCode).toBe(R.CLASSIFICATION_NOT_REVIEWABLE);
    });
    it('no seller channel, or several, fails closed instead of guessing', async () => {
        expect((await run(goods({ line: makeLine({ product: { channels: [DEFAULT] } }) }))).reasonCode).toBe(R.LISTING_CHANNEL_UNRESOLVED);
        expect((await run(goods({ line: makeLine({ product: { channels: [DEFAULT, SELLER, { id: 9, code: 'b', sellerId: 4 }] } }) }))).reasonCode).toBe(R.LISTING_CHANNEL_UNRESOLVED);
    });
});

function postpaid(enquiry: object | null, product: object | null = { id: 7, deletedAt: null }, available = true) {
    const repos = new Map<unknown, unknown>([
        [SERVICE_ENQUIRY_ENTITY, { findOne: async () => enquiry }],
        [Product, { findOne: async () => product }],
    ]);
    return new PostpaidEligibilityStrategy(fakeConnection(repos, available));
}
const enquiry = (over: object = {}) => ({ id: 21, channelId: 2, productId: 7, buyerCustomerId: 5, status: 'REVIEW_ELIGIBLE', buyerConfirmedAt: new Date(), ...over });
const runPostpaid = (s: PostpaidEligibilityStrategy, customerId = 5) => s.evaluate(ctx(), customerId, 21);

describe('postpaid eligibility: the buyer-confirmed enquiry (Task 13.4 read side)', () => {
    it('a confirmed, undisputed enquiry of this customer is eligible with postpaid evidence and the enquiry channel', async () => {
        expect(await runPostpaid(postpaid(enquiry()))).toMatchObject({
            eligible: true,
            evidenceKind: ReviewEvidenceKind.BUYER_CONFIRMED_POSTPAID,
            productId: 7,
            channelId: 2,
            enquiryId: 21,
            orderLineId: null,
        });
    });
    it('guest enquiries and other customers\' enquiries look like "not found"', async () => {
        expect((await runPostpaid(postpaid(enquiry({ buyerCustomerId: null })))).reasonCode).toBe(R.TARGET_NOT_FOUND);
        expect((await runPostpaid(postpaid(enquiry({ buyerCustomerId: 6 })))).reasonCode).toBe(R.TARGET_NOT_FOUND);
        expect((await runPostpaid(postpaid(null))).reasonCode).toBe(R.TARGET_NOT_FOUND);
    });
    it.each([
        ['NEW', R.COMPLETION_NOT_REPORTED],
        ['ACKNOWLEDGED', R.COMPLETION_NOT_REPORTED],
        ['CLOSED', R.COMPLETION_NOT_REPORTED],
        ['COMPLETION_REPORTED', R.COMPLETION_NOT_CONFIRMED],
        ['BUYER_CONFIRMED', R.COMPLETION_NOT_CONFIRMED],
        ['BUYER_DISPUTED', R.COMPLETION_DISPUTED],
        ['UNDER_REVIEW', R.COMPLETION_DISPUTED],
        ['REVIEW_SUBMITTED', R.ALREADY_REVIEWED],
    ])('status %s -> %s', async (status, reason) => {
        expect((await runPostpaid(postpaid(enquiry({ status })))).reasonCode).toBe(reason);
    });
    it('REVIEW_ELIGIBLE without the buyer\'s confirmation fails closed', async () => {
        expect((await runPostpaid(postpaid(enquiry({ buyerConfirmedAt: null })))).reasonCode).toBe(R.COMPLETION_NOT_CONFIRMED);
    });
    it('a deleted product is not reviewable', async () => {
        expect((await runPostpaid(postpaid(enquiry(), { id: 7, deletedAt: new Date() }))).reasonCode).toBe(R.PRODUCT_NOT_AVAILABLE);
    });
    it('without the seller plugin there is no postpaid workflow, and nothing throws', async () => {
        const s = postpaid(enquiry(), undefined, false);
        expect(s.isAvailable()).toBe(false);
        expect((await runPostpaid(s)).reasonCode).toBe(R.POSTPAID_WORKFLOW_UNAVAILABLE);
    });
});

describe('prepaid service eligibility: a session was attended (DEC-076)', () => {
    const prepaid = (over: { line?: unknown; attendedSeconds?: number; refunded?: boolean; settled?: number; options?: ReviewsPluginOptions } = {}) =>
        goods({
            line: makeLine({ product: { customFields: { serviceClassification: 'PREPAID_SERVICE' } } }),
            fulfillmentLines: [],
            ...over,
        });
    it('attended for the minimum time -> verified purchase, with no fulfillment needed', async () => {
        expect(await run(prepaid({ attendedSeconds: 600 }))).toMatchObject({
            eligible: true,
            reasonCode: R.ELIGIBLE,
            evidenceKind: ReviewEvidenceKind.VERIFIED_PURCHASE,
            channelId: 2,
            orderLineId: 40,
        });
    });
    it('a missing classification means PREPAID_SERVICE, so it follows the same rule', async () => {
        const line = makeLine({ product: { customFields: {} } });
        expect((await run(prepaid({ line, attendedSeconds: 900 }))).eligible).toBe(true);
        expect((await run(prepaid({ line, attendedSeconds: 0 }))).reasonCode).toBe(R.NOT_ATTENDED);
    });
    it('never attended -> NOT_ATTENDED', async () => {
        expect((await run(prepaid({ attendedSeconds: 0 }))).reasonCode).toBe(R.NOT_ATTENDED);
    });
    it('attended for less than the minimum -> ATTENDANCE_TOO_SHORT', async () => {
        expect((await run(prepaid({ attendedSeconds: 599 }))).reasonCode).toBe(R.ATTENDANCE_TOO_SHORT);
    });
    it('the minimum is configurable', async () => {
        const options = { minimumAttendedSeconds: 60 };
        expect((await run(prepaid({ attendedSeconds: 61, options }))).eligible).toBe(true);
        expect((await run(prepaid({ attendedSeconds: 59, options }))).reasonCode).toBe(R.ATTENDANCE_TOO_SHORT);
    });
    it('a delivered fulfillment is not attendance: it does not make a prepaid service reviewable', async () => {
        expect((await run(prepaid({ attendedSeconds: 0, options: { fulfillmentBackedClassifications: ['PHYSICAL_GOODS'] } }))).eligible).toBe(false);
    });
    it('attendance does not skip the common checks: an unpaid line is refused', async () => {
        expect((await run(prepaid({ attendedSeconds: 3600, settled: 0 }))).reasonCode).toBe(R.PAYMENT_NOT_SETTLED);
    });
    it('attendance does not skip ownership: another customer\'s line is not found', async () => {
        const strategy = prepaid({ attendedSeconds: 3600 });
        expect((await run(strategy, 999)).reasonCode).toBe(R.TARGET_NOT_FOUND);
    });
    it('the attendance of this Customer and this line is what is asked for', async () => {
        const repos = new Map<unknown, unknown>();
        const attendance = { attendedSeconds: vi.fn(async () => 700) };
        const strategy = new OrderLineEligibilityStrategy(
            fakeConnection(
                new Map<unknown, unknown>([
                    [OrderLine, { findOne: async () => makeLine({ product: { customFields: { serviceClassification: 'PREPAID_SERVICE' } } }) }],
                    [Payment, { createQueryBuilder: () => fakeQb({ getCount: 1 }) }],
                    ...repos,
                ]),
            ),
            { isFullyRefunded: async () => false } as any,
            attendance as any,
            resolveReviewsOptions(),
        );
        await run(strategy);
        expect(attendance.attendedSeconds).toHaveBeenCalledWith(expect.anything(), 5, 40);
    });
});

describe('refunds (DEC-076)', () => {
    it('a fully refunded goods line is not reviewable, even when delivered', async () => {
        expect((await run(goods({ refunded: true }))).reasonCode).toBe(R.LINE_REFUNDED);
    });
    it('a fully refunded prepaid service line is not reviewable, even when attended', async () => {
        const line = makeLine({ product: { customFields: { serviceClassification: 'PREPAID_SERVICE' } } });
        expect((await run(goods({ line, refunded: true, attendedSeconds: 3600 }))).reasonCode).toBe(R.LINE_REFUNDED);
    });
    it('the refund check runs after ownership and payment, so it reveals nothing to another customer', async () => {
        expect((await run(goods({ refunded: true }), 999)).reasonCode).toBe(R.TARGET_NOT_FOUND);
        expect((await run(goods({ refunded: true, settled: 0 }))).reasonCode).toBe(R.PAYMENT_NOT_SETTLED);
    });
});
