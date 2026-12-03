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

export const singleSellerOrderProcess: OrderProcess<'AddingItems'> = {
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
                'lines.productVariant',
                'lines.productVariant.product',
                'lines.productVariant.product.channels',
                'lines.productVariant.product.channels.seller',
            ],
        });

        if (!order.lines?.length) {
            return 'Cannot transition an empty order into payment.';
        }

        const defaultChannel = await channelService.getDefaultChannel(ctx);
        const sellerChannelIds = new Set<string>();

        for (const line of order.lines) {
            const variant = line.productVariant;
            const classification =
                variant.customFields?.serviceClassification ??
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
            sellerChannelIds.add(String(sellerChannel.id));

            const readiness = readinessPolicy.evaluate(sellerChannel.seller!);
            if (!readiness.canAcceptPrepaidPayments) {
                return 'Seller readiness does not allow prepaid payment transition.';
            }
        }

        if (sellerChannelIds.size > 1) {
            return 'Order contains items from multiple sellers, which is not permitted.';
        }
    },
};
