import {
    Channel,
    Order,
    OrderLine,
    Product,
    ProductVariant,
    RequestContext,
    Seller,
} from '@vendure/core';
import { describe, expect, it, vi } from 'vitest';

import {
    SellerStatus,
    ServiceClassification,
} from '../../catalogue/service-classification';
import { SingleSellerOrderInterceptor } from '../../checkout/single-seller-order.interceptor';
import { BuyerConfirmationTokenService } from '../../enquiries/buyer-confirmation-token.service';
import { ServiceEnquiryStateMachine } from '../../enquiries/service-enquiry-state-machine';
import { ServiceEnquiry } from '../../entities/service-enquiry.entity';
import { ContactTokenService } from '../../onboarding/contact-token.service';
import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';
import { resolveSellerMarketplaceOptions } from '../../seller-marketplace.options';
import { ServiceEnquiryEventsPublisher } from '../../subscribers/service-enquiry-events.publisher';

function buildInterceptor() {
    const interceptor = new SingleSellerOrderInterceptor();
    const defaultChannel = new Channel({ id: 1, code: '__default_channel__' });

    const fakeInjector = {
        get: (token: any) => {
            if (token === SellerReadinessPolicy) {
                return new SellerReadinessPolicy();
            }
            if (token?.name === 'EntityHydrator') {
                return { hydrate: vi.fn(async () => undefined) };
            }
            if (token?.name === 'ChannelService') {
                return { getDefaultChannel: vi.fn(async () => defaultChannel) };
            }
            return new SellerReadinessPolicy();
        },
    } as any;

    interceptor.init(fakeInjector);
    return interceptor;
}

function makeVariant(opts: {
    id: number;
    channelId: number;
    sellerStatus: SellerStatus;
    prepaidReady: boolean;
    classification: ServiceClassification;
    shippingConfigured?: boolean;
}): ProductVariant {
    const seller = new Seller({
        id: opts.channelId * 10,
        name: `Seller ${opts.channelId}`,
        customFields: {
            status: opts.sellerStatus,
            emailVerified: true,
            phoneVerified: true,
            testIntegrationVerified: opts.prepaidReady,
            livePaymentsEnabled: opts.prepaidReady,
            shipFromPostalCode: opts.shippingConfigured ? '560001' : null,
            shippingConfiguredAt: opts.shippingConfigured ? new Date() : null,
        },
    });
    const channel = new Channel({
        id: opts.channelId,
        code: `seller-${opts.channelId}`,
        seller,
        sellerId: seller.id,
    });
    const product = new Product({
        id: opts.id * 100,
        channels: [channel],
        customFields: {
            serviceClassification: opts.classification,
        },
    });
    return new ProductVariant({
        id: opts.id,
        sku: `SKU-${opts.id}`,
        product,
    });
}

describe('SingleSellerOrderInterceptor & Anti-Self-Confirmation Security', () => {
    it('blocks POSTPAID_SERVICE from being added to cart', async () => {
        const interceptor = buildInterceptor();
        const ctx = new RequestContext({
            apiType: 'shop',
            channel: new Channel({ id: 1, code: '__default_channel__' }),
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });

        const variant = makeVariant({
            id: 1,
            channelId: 2,
            sellerStatus: SellerStatus.ACTIVE,
            prepaidReady: true,
            classification: ServiceClassification.POSTPAID_SERVICE,
        });

        const err = await interceptor.willAddItemToOrder(ctx, new Order({ lines: [] }), {
            productVariant: variant,
            quantity: 1,
        });

        expect(err).toMatch(/Postpaid services cannot be added/i);
    });

    it('allows multi-seller aggregate carts on Default Channel (ADR-013) while rejecting cross-seller mixing on Seller Channels', async () => {
        const interceptor = buildInterceptor();
        const defaultCtx = new RequestContext({
            apiType: 'shop',
            channel: new Channel({ id: 1, code: '__default_channel__' }),
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });
        const sellerACtx = new RequestContext({
            apiType: 'shop',
            channel: new Channel({ id: 2, code: 'seller-2' }),
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });

        const sellerAVariant = makeVariant({
            id: 1,
            channelId: 2,
            sellerStatus: SellerStatus.ACTIVE,
            prepaidReady: true,
            classification: ServiceClassification.PREPAID_SERVICE,
        });
        const sellerBVariant = makeVariant({
            id: 2,
            channelId: 3,
            sellerStatus: SellerStatus.ACTIVE,
            prepaidReady: true,
            classification: ServiceClassification.PREPAID_SERVICE,
        });

        // Default Channel allows adding Seller A and Seller B to the same aggregate cart
        const okDefaultA = await interceptor.willAddItemToOrder(defaultCtx, new Order({ lines: [] }), {
            productVariant: sellerAVariant,
            quantity: 1,
        });
        expect(okDefaultA).toBeUndefined();

        const orderWithA = new Order({
            lines: [new OrderLine({ productVariant: sellerAVariant, quantity: 1 })],
        });
        const okDefaultB = await interceptor.willAddItemToOrder(defaultCtx, orderWithA, {
            productVariant: sellerBVariant,
            quantity: 1,
        });
        expect(okDefaultB).toBeUndefined();

        // Seller Channel still blocks items from any other seller Channel
        const blockedSellerCtx = await interceptor.willAddItemToOrder(sellerACtx, orderWithA, {
            productVariant: sellerBVariant,
            quantity: 1,
        });
        expect(blockedSellerCtx).toMatch(/does not belong to the active seller Channel|single seller/i);
    });

    it('blocks PHYSICAL_GOODS items when seller shipping configuration is incomplete', async () => {
        const interceptor = buildInterceptor();
        const defaultCtx = new RequestContext({
            apiType: 'shop',
            channel: new Channel({ id: 1, code: '__default_channel__' }),
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });

        const unconfiguredPhysical = makeVariant({
            id: 10,
            channelId: 2,
            sellerStatus: SellerStatus.ACTIVE,
            prepaidReady: true,
            classification: ServiceClassification.PHYSICAL_GOODS,
            shippingConfigured: false,
        });
        const configuredPhysical = makeVariant({
            id: 11,
            channelId: 2,
            sellerStatus: SellerStatus.ACTIVE,
            prepaidReady: true,
            classification: ServiceClassification.PHYSICAL_GOODS,
            shippingConfigured: true,
        });

        const blocked = await interceptor.willAddItemToOrder(defaultCtx, new Order({ lines: [] }), {
            productVariant: unconfiguredPhysical,
            quantity: 1,
        });
        expect(blocked).toMatch(/shipping configuration/i);

        const allowed = await interceptor.willAddItemToOrder(defaultCtx, new Order({ lines: [] }), {
            productVariant: configuredPhysical,
            quantity: 1,
        });
        expect(allowed).toBeUndefined();
    });

    it('rejects seller admin self-confirmation on postpaid completion token', async () => {
        const rawToken = 'confirm-token-secret-123';
        const tokenService = new ContactTokenService({} as any);
        const tokenHash = tokenService.hashToken(rawToken);

        const enquiry = new ServiceEnquiry({
            id: 55,
            code: 'ENQ-SELF',
            sellerId: 10,
            channelId: 42,
            productId: 100,
            buyerEmail: 'buyer@example.com',
            buyerConfirmationTokenHash: tokenHash,
            buyerConfirmationExpiresAt: new Date(Date.now() + 60_000),
            status: 'COMPLETION_REPORTED' as any,
        });

        const fakeAdmin = {
            id: 99,
            user: {
                roles: [
                    {
                        channels: [{ id: 42 }],
                    },
                ],
            },
        };

        const fakeConnection = {
            withTransaction: async (_ctx: any, fn: (txCtx: any) => Promise<any>) => fn(_ctx),
            getRepository: (_ctx: any, entity: any) => ({
                findOne: async () => {
                    if (entity === ServiceEnquiry) {
                        return enquiry;
                    }
                    if (entity?.name === 'Administrator') {
                        return fakeAdmin;
                    }
                    return null;
                },
                update: async () => ({ affected: 1 }),
                save: async (x: any) => x,
            }),
        } as any;

        const confirmationService = new BuyerConfirmationTokenService(
            fakeConnection,
            tokenService,
            new ServiceEnquiryStateMachine(),
            new ServiceEnquiryEventsPublisher({ publish: vi.fn() } as any, fakeConnection),
            resolveSellerMarketplaceOptions(),
        );

        const sellerAdminCtx = new RequestContext({
            apiType: 'admin',
            channel: new Channel({ id: 42, code: 'seller-42' }),
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: {
                id: 'sess-1',
                token: 'tok',
                expires: new Date(Date.now() + 60_000),
                cacheExpiry: Date.now() + 60_000,
                user: { id: 888, identifier: 'seller@example.com', verified: true, channelPermissions: [] },
            },
        });

        await expect(confirmationService.confirmCompletion(sellerAdminCtx, rawToken)).rejects.toThrow();
    });
});
