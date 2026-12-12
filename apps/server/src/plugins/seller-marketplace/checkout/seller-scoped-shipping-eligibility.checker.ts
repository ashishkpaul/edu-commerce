import {
    Channel,
    ChannelService,
    EntityHydrator,
    Injector,
    LanguageCode,
    Order,
    OrderLine,
    ShippingEligibilityChecker,
} from '@vendure/core';

let entityHydrator: EntityHydrator;
let channelService: ChannelService;

function resolveLineSellerChannelId(
    line: OrderLine,
    defaultChannelId: string | number,
): string | undefined {
    if (line.sellerChannelId != null && String(line.sellerChannelId) !== String(defaultChannelId)) {
        return String(line.sellerChannelId);
    }
    if (
        line.sellerChannel?.id != null &&
        String(line.sellerChannel.id) !== String(defaultChannelId)
    ) {
        return String(line.sellerChannel.id);
    }
    const channels = line.productVariant?.product?.channels ?? [];
    const sellerChannel = channels.find(
        (ch: Channel) =>
            String(ch.id) !== String(defaultChannelId) && ch.seller != null,
    );
    return sellerChannel ? String(sellerChannel.id) : undefined;
}

/**
 * Ensures a ShippingMethod belonging to a seller Channel is only eligible when
 * the Order contains items from that seller Channel (and meets any seller-group
 * order minimum). Prevents Seller A's shipping methods from applying to Seller B's lines.
 */
export const sellerScopedShippingEligibilityChecker = new ShippingEligibilityChecker({
    code: 'seller-scoped-shipping-eligibility',
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Eligible only when the order contains items from the seller Channel owning this shipping method',
        },
    ],
    args: {
        orderMinimum: {
            type: 'int',
            defaultValue: 0,
            ui: { component: 'currency-form-input' },
            label: [{ languageCode: LanguageCode.en, value: 'Minimum seller subtotal' }],
            description: [
                {
                    languageCode: LanguageCode.en,
                    value: 'Minimum subtotal of matching seller lines required for eligibility',
                },
            ],
        },
    },
    init(injector: Injector) {
        entityHydrator = injector.get(EntityHydrator);
        channelService = injector.get(ChannelService);
    },
    async check(ctx, order, args, method) {
        if (!method.channels?.length) {
            await entityHydrator.hydrate(ctx, method, { relations: ['channels'] });
        }
        await entityHydrator.hydrate(ctx, order, {
            relations: [
                'lines',
                'lines.sellerChannel',
                'lines.productVariant',
                'lines.productVariant.product',
                'lines.productVariant.product.channels',
                'lines.productVariant.product.channels.seller',
            ],
        });

        const lines = (order as Order).lines ?? [];
        if (!lines.length) {
            return false;
        }

        const defaultChannel = await channelService.getDefaultChannel(ctx);
        const methodSellerChannelIds = new Set(
            (method.channels ?? [])
                .filter(ch => String(ch.id) !== String(defaultChannel.id))
                .map(ch => String(ch.id)),
        );

        const orderMinimum = Number(args.orderMinimum ?? 0);

        if (methodSellerChannelIds.size === 0) {
            return (order.subTotalWithTax ?? 0) >= orderMinimum;
        }

        const matchingLines = lines.filter(line => {
            const lineSellerChannelId = resolveLineSellerChannelId(
                line,
                defaultChannel.id,
            );
            return Boolean(
                lineSellerChannelId && methodSellerChannelIds.has(lineSellerChannelId),
            );
        });

        if (!matchingLines.length) {
            return false;
        }

        const sellerSubtotal = matchingLines.reduce(
            (sum, line) => sum + (line.proratedLinePriceWithTax ?? line.linePriceWithTax ?? 0),
            0,
        );
        return sellerSubtotal >= orderMinimum;
    },
});
