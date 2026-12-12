import {
    Channel,
    ChannelService,
    EntityHydrator,
    Injector,
    Order,
    OrderInterceptor,
    ProductVariant,
    RequestContext,
    Seller,
    WillAddItemToOrderInput,
    WillAdjustOrderLineInput,
} from '@vendure/core';

import {
    SellerStatus,
    ServiceClassification,
} from '../catalogue/service-classification';
import { SellerReadinessPolicy } from '../onboarding/seller-readiness.policy';

/**
 * Marketplace OrderInterceptor (ADR-013 §5):
 * - Always rejects POSTPAID_SERVICE lines from online cart/checkout.
 * - Enforces seller lifecycle, payment readiness, and shipping readiness (for PHYSICAL_GOODS).
 * - On Seller Channels (`ctx.channelId !== defaultChannel.id`), strictly enforces
 *   single-seller isolation (items must belong to the active Channel).
 * - On the Default Channel (`ctx.channelId === defaultChannel.id`), permits
 *   multi-seller aggregate carts for unified checkout + `MvOrderSellerStrategy` splitting.
 */
export class SingleSellerOrderInterceptor implements OrderInterceptor {
    private entityHydrator: EntityHydrator;
    private channelService: ChannelService;
    private readinessPolicy: SellerReadinessPolicy;

    init(injector: Injector): void {
        this.entityHydrator = injector.get(EntityHydrator);
        this.channelService = injector.get(ChannelService);
        this.readinessPolicy = injector.get(SellerReadinessPolicy);
    }

    async willAddItemToOrder(
        ctx: RequestContext,
        order: Order,
        input: WillAddItemToOrderInput,
    ): Promise<void | string> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const isDefaultChannelContext = String(ctx.channelId) === String(defaultChannel.id);
        const variant = input.productVariant;

        await this.entityHydrator.hydrate(ctx, variant, {
            relations: ['product', 'product.channels', 'product.channels.seller'],
        });

        const classification = this.resolveClassification(variant);
        if (classification === ServiceClassification.POSTPAID_SERVICE) {
            return 'Postpaid services cannot be added to cart or checked out online. Please submit a service enquiry instead.';
        }

        const incomingSellerChannel = this.resolveSellerChannel(variant, defaultChannel.id);
        if (!incomingSellerChannel) {
            return 'Only active marketplace seller listings can be added to a buyer cart.';
        }

        const incomingSeller = incomingSellerChannel.seller;
        if (!incomingSeller) {
            return 'Seller account for this listing could not be verified.';
        }

        const readinessError = this.validateSellerForPrepaidCheckout(
            incomingSeller,
            classification,
        );
        if (readinessError) {
            return readinessError;
        }

        if (
            !isDefaultChannelContext &&
            String(ctx.channelId) !== String(incomingSellerChannel.id)
        ) {
            return 'This item does not belong to the active seller Channel.';
        }

        if (order.lines?.length) {
            await this.entityHydrator.hydrate(ctx, order, {
                relations: [
                    'lines',
                    'lines.productVariant',
                    'lines.productVariant.product',
                    'lines.productVariant.product.channels',
                    'lines.productVariant.product.channels.seller',
                ],
            });

            for (const existingLine of order.lines) {
                if (
                    this.resolveClassification(existingLine.productVariant) ===
                    ServiceClassification.POSTPAID_SERVICE
                ) {
                    return 'Order contains a postpaid service item and cannot proceed through checkout.';
                }
                if (!isDefaultChannelContext) {
                    const existingSellerChannel = this.resolveSellerChannel(
                        existingLine.productVariant,
                        defaultChannel.id,
                    );
                    if (
                        existingSellerChannel &&
                        String(existingSellerChannel.id) !== String(incomingSellerChannel.id)
                    ) {
                        return 'Orders in a seller storefront may only contain items from a single seller. Please complete or clear your current cart first.';
                    }
                }
            }
        }
    }

    async willAdjustOrderLine(
        ctx: RequestContext,
        order: Order,
        input: WillAdjustOrderLineInput,
    ): Promise<void | string> {
        if (input.quantity <= 0) {
            return;
        }
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const isDefaultChannelContext = String(ctx.channelId) === String(defaultChannel.id);

        await this.entityHydrator.hydrate(ctx, input.orderLine, {
            relations: [
                'productVariant',
                'productVariant.product',
                'productVariant.product.channels',
                'productVariant.product.channels.seller',
            ],
        });

        const variant = input.orderLine.productVariant;
        const classification = this.resolveClassification(variant);
        if (classification === ServiceClassification.POSTPAID_SERVICE) {
            return 'Postpaid services cannot remain in a prepaid Order.';
        }

        const sellerChannel = this.resolveSellerChannel(variant, defaultChannel.id);
        if (!sellerChannel?.seller) {
            return 'Seller account for this listing could not be verified.';
        }

        if (!isDefaultChannelContext && String(ctx.channelId) !== String(sellerChannel.id)) {
            return 'This item does not belong to the active seller Channel.';
        }

        const readinessError = this.validateSellerForPrepaidCheckout(
            sellerChannel.seller,
            classification,
        );
        if (readinessError) {
            return readinessError;
        }

        if (!isDefaultChannelContext && order.lines?.length) {
            await this.entityHydrator.hydrate(ctx, order, {
                relations: [
                    'lines',
                    'lines.productVariant',
                    'lines.productVariant.product',
                    'lines.productVariant.product.channels',
                ],
            });

            for (const line of order.lines) {
                const otherChannel = this.resolveSellerChannel(
                    line.productVariant,
                    defaultChannel.id,
                );
                if (otherChannel && String(otherChannel.id) !== String(sellerChannel.id)) {
                    return 'Orders in a seller storefront may only contain items from a single seller.';
                }
            }
        }
    }

    private resolveClassification(variant: ProductVariant): ServiceClassification {
        // Service classification is canonical on the Product.
        return (
            variant.product?.customFields?.serviceClassification ??
            ServiceClassification.PREPAID_SERVICE
        );
    }

    private resolveSellerChannel(
        variant: ProductVariant,
        defaultChannelId: string | number,
    ): Channel | undefined {
        const channels = variant.product?.channels ?? [];
        const sellerChannels = channels.filter(
            ch => String(ch.id) !== String(defaultChannelId) && ch.seller != null,
        );
        if (sellerChannels.length !== 1) {
            return undefined;
        }
        return sellerChannels[0];
    }

    private validateSellerForPrepaidCheckout(
        seller: Seller,
        classification: ServiceClassification,
    ): string | undefined {
        const readiness = this.readinessPolicy.evaluate(seller);
        if (readiness.status === SellerStatus.SUSPENDED) {
            return 'This seller account is currently suspended.';
        }
        if (readiness.status === SellerStatus.REJECTED) {
            return 'This seller account is not approved for marketplace sales.';
        }
        if (!readiness.canPublishListings) {
            return 'This seller has not completed verification and activation yet.';
        }
        if (!readiness.canAcceptPrepaidPayments) {
            return 'This seller is not yet configured to accept prepaid payments.';
        }
        if (
            classification === ServiceClassification.PHYSICAL_GOODS &&
            !readiness.canListPhysicalGoods
        ) {
            return 'This seller has not completed shipping configuration for physical goods.';
        }
        return undefined;
    }
}
