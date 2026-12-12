import {
    Channel,
    ChannelService,
    EntityHydrator,
    Injector,
    Logger,
    Order,
    OrderLine,
    OrderSellerStrategy,
    RequestContext,
    ShippingLine,
    SplitOrderContents,
} from '@vendure/core';

const loggerCtx = 'MvOrderSellerStrategy';

/**
 * Multi-vendor OrderSellerStrategy (ADR-013 §2):
 * - Tags every added OrderLine with its authoritative seller Channel (`setOrderLineSellerChannel`).
 * - Splits aggregate marketplace Orders on the Default Channel by seller Channel (`splitOrder`),
 *   keeping each seller's OrderLines paired with that seller's ShippingLines.
 */
export class MvOrderSellerStrategy implements OrderSellerStrategy {
    private entityHydrator: EntityHydrator;
    private channelService: ChannelService;

    init(injector: Injector): void {
        this.entityHydrator = injector.get(EntityHydrator);
        this.channelService = injector.get(ChannelService);
    }

    async setOrderLineSellerChannel(
        ctx: RequestContext,
        orderLine: OrderLine,
    ): Promise<Channel | undefined> {
        await this.entityHydrator.hydrate(ctx, orderLine, {
            relations: [
                'productVariant',
                'productVariant.product',
                'productVariant.product.channels',
                'productVariant.product.channels.seller',
            ],
        });

        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const sellerChannels = (orderLine.productVariant?.product?.channels ?? []).filter(
            ch => String(ch.id) !== String(defaultChannel.id) && ch.seller != null,
        );

        return sellerChannels.length === 1 ? sellerChannels[0] : undefined;
    }

    async splitOrder(
        ctx: RequestContext,
        order: Order,
    ): Promise<SplitOrderContents[]> {
        if (String(order.type) === 'Seller') {
            return [];
        }

        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        // Orders placed directly inside an individual seller Channel do not need splitting.
        if (String(ctx.channelId) !== String(defaultChannel.id)) {
            return [];
        }

        await this.entityHydrator.hydrate(ctx, order, {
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

        const lines = order.lines ?? [];
        if (!lines.length) {
            return [];
        }

        const linesBySellerChannel = new Map<string, { channelId: string | number; lines: OrderLine[] }>();
        for (const line of lines) {
            const sellerChannel = await this.resolveSellerChannelForLine(
                ctx,
                line,
                defaultChannel,
            );
            const key = String(sellerChannel.id);
            const bucket = linesBySellerChannel.get(key) ?? {
                channelId: sellerChannel.id,
                lines: [],
            };
            bucket.lines.push(line);
            linesBySellerChannel.set(key, bucket);
        }

        const splitContents: SplitOrderContents[] = [];
        for (const [channelKey, bucket] of linesBySellerChannel.entries()) {
            const referencedShippingLineIds = new Set(
                bucket.lines
                    .map(l => l.shippingLineId)
                    .filter((id): id is string | number => id != null)
                    .map(String),
            );

            const matchingShippingLines: ShippingLine[] = (order.shippingLines ?? []).filter(sl => {
                if (referencedShippingLineIds.has(String(sl.id))) {
                    return true;
                }
                const methodChannels = sl.shippingMethod?.channels ?? [];
                return methodChannels.some(ch => String(ch.id) === channelKey);
            });

            splitContents.push({
                channelId: bucket.channelId,
                state: order.state,
                lines: bucket.lines,
                shippingLines: matchingShippingLines,
            });
        }

        return splitContents;
    }

    async afterSellerOrdersCreated(
        _ctx: RequestContext,
        aggregateOrder: Order,
        sellerOrders: Order[],
    ): Promise<void> {
        Logger.verbose(
            `Split aggregate Order ${aggregateOrder.code} into ${sellerOrders.length} seller order(s): ${sellerOrders
                .map(o => o.code)
                .join(', ')}`,
            loggerCtx,
        );
    }

    private async resolveSellerChannelForLine(
        ctx: RequestContext,
        line: OrderLine,
        defaultChannel: Channel,
    ): Promise<Channel> {
        if (
            line.sellerChannel &&
            String(line.sellerChannel.id) !== String(defaultChannel.id)
        ) {
            return line.sellerChannel;
        }
        const fromStrategy = await this.setOrderLineSellerChannel(ctx, line);
        return fromStrategy ?? defaultChannel;
    }
}
