import {
    Channel,
    ChannelService,
    EntityHydrator,
    Injector,
    Order,
    OrderLine,
    RequestContext,
    ShippingLine,
    ShippingLineAssignmentStrategy,
} from '@vendure/core';

/**
 * Assigns each ShippingLine only to the OrderLines whose seller Channel matches
 * the ShippingMethod's seller Channel(s) (ADR-013 §3).
 */
export class SellerShippingLineAssignmentStrategy implements ShippingLineAssignmentStrategy {
    private entityHydrator: EntityHydrator;
    private channelService: ChannelService;

    init(injector: Injector): void {
        this.entityHydrator = injector.get(EntityHydrator);
        this.channelService = injector.get(ChannelService);
    }

    async assignShippingLineToOrderLines(
        ctx: RequestContext,
        shippingLine: ShippingLine,
        order: Order,
    ): Promise<OrderLine[]> {
        await this.entityHydrator.hydrate(ctx, shippingLine, {
            relations: ['shippingMethod', 'shippingMethod.channels'],
        });
        await this.entityHydrator.hydrate(ctx, order, {
            relations: [
                'lines',
                'lines.sellerChannel',
                'lines.productVariant',
                'lines.productVariant.product',
                'lines.productVariant.product.channels',
                'lines.productVariant.product.channels.seller',
            ],
        });

        const lines = order.lines ?? [];
        if (!lines.length) {
            return [];
        }

        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const methodChannels = shippingLine.shippingMethod?.channels ?? [];
        const methodSellerChannelIds = new Set(
            methodChannels
                .filter(ch => String(ch.id) !== String(defaultChannel.id))
                .map(ch => String(ch.id)),
        );

        // Fallback for platform-level methods assigned only to Default Channel
        if (methodSellerChannelIds.size === 0) {
            return lines;
        }

        return lines.filter(line => {
            const lineChannelId = this.resolveLineSellerChannelId(line, defaultChannel.id);
            return Boolean(lineChannelId && methodSellerChannelIds.has(lineChannelId));
        });
    }

    private resolveLineSellerChannelId(
        line: OrderLine,
        defaultChannelId: string | number,
    ): string | undefined {
        if (
            line.sellerChannelId != null &&
            String(line.sellerChannelId) !== String(defaultChannelId)
        ) {
            return String(line.sellerChannelId);
        }
        if (
            line.sellerChannel?.id != null &&
            String(line.sellerChannel.id) !== String(defaultChannelId)
        ) {
            return String(line.sellerChannel.id);
        }
        const sellerChannel = (line.productVariant?.product?.channels ?? []).find(
            (ch: Channel) =>
                String(ch.id) !== String(defaultChannelId) && ch.seller != null,
        );
        return sellerChannel ? String(sellerChannel.id) : undefined;
    }
}
