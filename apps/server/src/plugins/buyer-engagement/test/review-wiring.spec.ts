import { CustomerEvent, Permission } from '@vendure/core';
import { PERMISSIONS_METADATA_KEY } from '@vendure/core/dist/api/decorators/allow.decorator';
import { getConfigurationFunction, getPluginAPIExtensions } from '@vendure/core/dist/plugin/plugin-metadata';
import { DocumentNode, InputObjectTypeDefinitionNode, ObjectTypeDefinitionNode } from 'graphql';
import { Subject } from 'rxjs';
import { getMetadataArgsStorage } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { REVIEW_PERMISSION_NAME_LIST, REVIEW_PERMISSION_NAMES } from '../../../contracts';
import { SELLER_OWNER_BASE_PERMISSIONS } from '../../seller-marketplace/onboarding/seller-provisioning.service';
import { ReviewsAdminResolver } from '../api/reviews-admin.resolver';
import { reviewsAdminApiSchema, reviewsShopApiSchema } from '../api/reviews-schema';
import { ReviewsShopResolver } from '../api/reviews-shop.resolver';
import { buyerEngagementCombinedShopApiSchema, BuyerEngagementPlugin } from '../buyer-engagement.plugin';
import { ProductReview } from '../entities/product-review.entity';
import { ProductReviewReport } from '../entities/product-review-report.entity';
import { reviewPermissions } from '../permissions';
import { CustomerReviewCleanupSubscriber } from '../subscribers/customer-review-cleanup.subscriber';

const allowed = (proto: object, method: string): string[] => Reflect.getMetadata(PERMISSIONS_METADATA_KEY, (proto as any)[method]);
const objectType = (doc: DocumentNode, name: string) =>
    doc.definitions.find(d => d.kind === 'ObjectTypeDefinition' && d.name.value === name) as ObjectTypeDefinitionNode;
const extension = (doc: DocumentNode, name: string) =>
    doc.definitions.find(d => d.kind === 'ObjectTypeExtension' && d.name.value === name) as unknown as ObjectTypeDefinitionNode;
const inputType = (doc: DocumentNode, name: string) =>
    doc.definitions.find(d => d.kind === 'InputObjectTypeDefinition' && d.name.value === name) as InputObjectTypeDefinitionNode;

describe('permissions', () => {
    it('defines exactly the three names that the seller plugin grants by name', () => {
        expect(reviewPermissions.map(p => p.Permission).sort()).toEqual([...REVIEW_PERMISSION_NAME_LIST].sort());
    });
    it('registers them with Vendure as custom permissions', async () => {
        const config: any = await getConfigurationFunction(BuyerEngagementPlugin)!({ authOptions: { customPermissions: [] } } as any);
        expect(config.authOptions.customPermissions.map((p: any) => p.Permission)).toEqual(expect.arrayContaining([...REVIEW_PERMISSION_NAME_LIST]));
    });
    it('seller owner roles get review permissions, so a seller can moderate its own Channel (guards against drift)', () => {
        for (const name of REVIEW_PERMISSION_NAME_LIST) {
            expect(SELLER_OWNER_BASE_PERMISSIONS, name).toContain(name);
        }
    });
});

describe('Shop API access', () => {
    it('reading approved reviews is public; everything personal needs a logged-in Customer', () => {
        expect(allowed(ReviewsShopResolver.prototype, 'productReviews')).toEqual([Permission.Public]);
        for (const method of ['myProductReviews', 'reviewEligibility', 'submitProductReview', 'updateProductReview', 'deleteProductReview', 'reportProductReview']) {
            expect(allowed(ReviewsShopResolver.prototype, method), method).toEqual([Permission.Authenticated]);
        }
    });
});

describe('Admin API access', () => {
    it('each operation needs the matching review permission and nothing weaker', () => {
        const proto = ReviewsAdminResolver.prototype;
        for (const m of ['productReviews', 'productReview', 'productReviewHistory']) expect(allowed(proto, m), m).toEqual([REVIEW_PERMISSION_NAMES.read]);
        for (const m of ['approveProductReview', 'rejectProductReview']) expect(allowed(proto, m), m).toEqual([REVIEW_PERMISSION_NAMES.moderate]);
        expect(allowed(proto, 'setProductReviewReply')).toEqual([REVIEW_PERMISSION_NAMES.reply]);
    });
});

describe('schema: the server derives who, what and where (R1, R3)', () => {
    const forbidden = /^(customerId|customer|channelId|channel|productId|authorName|state|userId)$/;
    it('no Shop mutation takes a customer, channel, product or author as an argument', () => {
        const mutations = extension(reviewsShopApiSchema, 'Mutation');
        for (const field of mutations.fields ?? []) {
            for (const arg of field.arguments ?? []) {
                expect(arg.name.value, `${field.name.value}(${arg.name.value})`).not.toMatch(forbidden);
            }
        }
    });
    it('the submit and update inputs carry only the target and the content', () => {
        const submit = inputType(reviewsShopApiSchema, 'SubmitProductReviewInput').fields!.map(f => f.name.value).sort();
        expect(submit).toEqual(['body', 'enquiryId', 'orderLineId', 'rating', 'title']);
        const update = inputType(reviewsShopApiSchema, 'UpdateProductReviewInput').fields!.map(f => f.name.value).sort();
        expect(update).toEqual(['body', 'rating', 'title']);
    });
    it('the public review type reveals no customer identity, only a short display name', () => {
        const fields = objectType(reviewsShopApiSchema, 'ProductReview').fields!.map(f => f.name.value);
        expect(fields).toContain('authorName');
        expect(fields.filter(f => /customer|email|userId|orderLine|enquiry|channel/i.test(f))).toEqual([]);
    });
    it('the Admin API review type shows no customer identity either', () => {
        const fields = objectType(reviewsAdminApiSchema, 'ProductReview').fields!.map(f => f.name.value);
        expect(fields.filter(f => /customerId|customer\b|email|userId/i.test(f))).toEqual([]);
    });
    it('the Shop schema still carries Favorites next to reviews, in one extension', () => {
        expect(getPluginAPIExtensions([BuyerEngagementPlugin], 'shop')).toHaveLength(1);
        const mutations = extension(buyerEngagementCombinedShopApiSchema, 'Mutation').fields?.map(f => f.name.value) ?? [];
        // Two `extend type Mutation` blocks are merged; collect names from every block.
        const all = buyerEngagementCombinedShopApiSchema.definitions
            .filter(d => d.kind === 'ObjectTypeExtension' && d.name.value === 'Mutation')
            .flatMap(d => ((d as unknown as ObjectTypeDefinitionNode).fields ?? []).map(f => f.name.value));
        expect(all).toEqual(expect.arrayContaining(['addFavorite', 'removeFavorite', 'submitProductReview', 'reportProductReview']));
        expect(mutations.length).toBeGreaterThan(0);
    });
});

describe('database guarantees declared on the entities (R2)', () => {
    const indices = (target: Function) => getMetadataArgsStorage().indices.filter(i => i.target === target);
    it('one review per order line and per enquiry is a unique index', () => {
        const unique = indices(ProductReview).filter(i => i.unique);
        const columnsOf = (name: string) => unique.find(i => i.name === name)?.columns;
        expect(columnsOf('IDX_product_review_order_line')).toEqual(['orderLineId']);
        expect(columnsOf('IDX_product_review_service_enquiry')).toEqual(['serviceEnquiryId']);
    });
    it('one report per buyer and review is a unique index', () => {
        const unique = indices(ProductReviewReport).find(i => i.unique);
        expect(unique?.columns).toEqual(['reviewId', 'reporterCustomerId']);
    });
    it('the listing and moderation queries are indexed', () => {
        const names = indices(ProductReview).map(i => i.name);
        expect(names).toEqual(expect.arrayContaining(['IDX_product_review_product_state', 'IDX_product_review_channel_state']));
    });
});

describe('customer deletion subscriber', () => {
    function subscriber() {
        const events = new Subject<CustomerEvent>();
        const reviewService = { handleCustomerDeleted: vi.fn(async () => [7, 7, 8]) };
        const aggregate = { invalidate: vi.fn(async () => undefined) };
        const bus = { ofType: () => events.asObservable() };
        const sub = new CustomerReviewCleanupSubscriber(bus as any, reviewService as any, aggregate as any);
        sub.onModuleInit();
        return { events, reviewService, aggregate };
    }
    it('applies the policy on `deleted` only, and clears each affected product once', async () => {
        const { events, reviewService, aggregate } = subscriber();
        events.next({ type: 'updated', entity: { id: 5 } } as any);
        events.next({ type: 'deleted', entity: { id: 5 } } as any);
        await vi.waitFor(() => expect(aggregate.invalidate).toHaveBeenCalledTimes(2));
        expect(reviewService.handleCustomerDeleted).toHaveBeenCalledTimes(1);
        expect(reviewService.handleCustomerDeleted).toHaveBeenCalledWith(5);
    });
    it('a failure is swallowed so it can never block the customer deletion', async () => {
        const { events, reviewService } = subscriber();
        reviewService.handleCustomerDeleted.mockRejectedValueOnce(new Error('db down'));
        expect(() => events.next({ type: 'deleted', entity: { id: 5 } } as any)).not.toThrow();
        await vi.waitFor(() => expect(reviewService.handleCustomerDeleted).toHaveBeenCalled());
    });
});
