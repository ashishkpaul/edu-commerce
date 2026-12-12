import {
    Channel,
    ChannelService,
    EntityHydrator,
    Injector,
    OrderProcess,
} from '@vendure/core';

import { ServiceClassification } from '../catalogue/service-classification';
import { SellerReadinessPolicy } from '../onboarding/seller-readiness.policy';

let entityHydrator: EntityHydrator;
let channelService: ChannelService;
let readinessPolicy: SellerReadinessPolicy;

const GUARDED_TARGET_STATES = new Set([
    'ArrangingPayment',
    'PaymentAuthorized',
    'PaymentSettled',
]);

/**
 * Custom marketplace OrderProcess guard (ADR-013 §5):
 * - Blocks empty orders and POSTPAID_SERVICE lines from payment states.
 * - Verifies every line belongs to a single authoritative seller Channel whose seller
 *   satisfies `canAcceptPrepaidPayments` (and `canListPhysicalGoods` for PHYSICAL_GOODS).
 * - Enforces single-seller invariant on Seller Channels and child `OrderType.Seller` orders,
 *   while allowing multi-seller aggregate Orders on the Default Channel provided shipped
 *   seller groups have matching ShippingLines bound.
 */
export const marketplaceOrderProcess: OrderProcess<'AddingItems'> = {
    init(injector: Injector) {
        entityHydrator = injector.get(EntityHydrator);
        channelService = injector.get(ChannelService);
        readinessPolicy = injector.get(SellerReadinessPolicy);
    },

    async onTransitionStart(_fromState, toState, data) {
        if (!GUARDED_TARGET_STATES.has(String(toState))) {
            return;
        }

        const { ctx, order } = data;
        await entityHydrator.hydrate(ctx, order, {
            relations: [
                'lines',
                'lines.sellerChannel',
                'lines.productVariant',
                'lines.productVariant.product',
                'lines.productVariant.product.channels',
                'lines.productVariant.product.channels.seller',
                'shippingLines',
                'shippingLines.shippingMethod',
                'shippingLines.shippingMethod.channels',
            ],
        });

        if (!order.lines?.length) {
            return 'Cannot transition an empty order into payment.';
        }

        const defaultChannel = await channelService.getDefaultChannel(ctx);
        const isDefaultChannelContext = String(ctx.channelId) === String(defaultChannel.id);
        const sellerChannelIds = new Set<string>();
        const physicalSellerChannelIds = new Set<string>();

        for (const line of order.lines) {
            const variant = line.productVariant;
            const classification =
                variant.product?.customFields?.serviceClassification ??
                ServiceClassification.PREPAID_SERVICE;

            if (classification === ServiceClassification.POSTPAID_SERVICE) {
                return 'Order contains a POSTPAID_SERVICE line and cannot enter payment states.';
            }

            const sellerChannels = (variant.product?.channels ?? []).filter(
                (ch: Channel) =>
                    String(ch.id) !== String(defaultChannel.id) && ch.seller != null,
            );

            if (sellerChannels.length !== 1 || !sellerChannels[0].seller) {
                return 'Every order line must resolve to a single authoritative seller Channel.';
            }

            const sellerChannel = sellerChannels[0];
            const sellerChannelId = String(sellerChannel.id);
            sellerChannelIds.add(sellerChannelId);

            if (!isDefaultChannelContext && sellerChannelId !== String(ctx.channelId)) {
                return 'Order contains lines that do not belong to the active seller Channel.';
            }

            const readiness = readinessPolicy.evaluate(sellerChannel.seller!);
            if (!readiness.canAcceptPrepaidPayments) {
                return 'Seller readiness does not allow prepaid payment transition.';
            }

            if (classification === ServiceClassification.PHYSICAL_GOODS) {
                if (!readiness.canListPhysicalGoods) {
                    return 'Seller has not completed shipping configuration for physical goods.';
                }
                physicalSellerChannelIds.add(sellerChannelId);
            }
        }

        if (
            (!isDefaultChannelContext || String(order.type) === 'Seller') &&
            sellerChannelIds.size > 1
        ) {
            return 'Order contains items from multiple sellers, which is not permitted on this Channel.';
        }

        // For aggregate Default Channel orders containing physical goods, ensure each
        // physical seller group is covered by a matching ShippingLine.
        if (physicalSellerChannelIds.size > 0) {
            const shippingLines = order.shippingLines ?? [];
            if (!shippingLines.length) {
                return 'A shipping method is required before checkout when ordering physical goods.';
            }
            for (const physicalSellerChannelId of physicalSellerChannelIds) {
                const sellerLines = order.lines.filter(line => {
                    const ch = (line.productVariant?.product?.channels ?? []).find(
                        c => String(c.id) !== String(defaultChannel.id) && c.seller != null,
                    );
                    return ch && String(ch.id) === physicalSellerChannelId;
                });

                const coveredByLineRef = sellerLines.every(
                    l =>
                        l.shippingLineId != null &&
                        shippingLines.some(sl => String(sl.id) === String(l.shippingLineId)),
                );
                const coveredByMethodChannel = shippingLines.some(sl =>
                    (sl.shippingMethod?.channels ?? []).some(
                        ch => String(ch.id) === physicalSellerChannelId,
                    ),
                );
                if (!coveredByLineRef && !coveredByMethodChannel) {
                    return 'Every seller group with physical goods must have a matching shipping method assigned.';
                }
            }
        }
    },
};

/**
 * Backward-compatible alias retained for existing imports.
 */
export const singleSellerOrderProcess = marketplaceOrderProcess;
