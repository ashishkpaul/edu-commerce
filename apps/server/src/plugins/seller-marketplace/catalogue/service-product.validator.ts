import { Injectable, OnApplicationBootstrap, Optional } from '@nestjs/common';
import {
    Channel,
    ChannelService,
    EntityNotFoundError,
    EventBus,
    ForbiddenError,
    ID,
    Logger,
    Product,
    ProductEvent,
    ProductVariant,
    ProductVariantEvent,
    RequestContext,
    Seller,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';

import { SellerCategoryService } from './seller-category.service';
import {
    DeliveryMode,
    PricingDisplayMode,
    ServiceClassification,
} from './service-classification';
import { ServiceListingPolicy } from './service-listing.policy';

export interface AuthoritativeListingResolution {
    product: Product;
    variant: ProductVariant | null;
    channel: Channel;
    seller: Seller;
    serviceClassification: ServiceClassification;
    deliveryMode: DeliveryMode;
    pricingDisplayMode: PricingDisplayMode;
}

@Injectable()
export class ServiceProductValidator implements OnApplicationBootstrap {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly channelService: ChannelService,
        private readonly eventBus: EventBus,
        private readonly listingPolicy: ServiceListingPolicy,
        @Optional() private readonly categoryService?: SellerCategoryService,
    ) {}

    onApplicationBootstrap(): void {
        this.eventBus.ofType(ProductEvent).subscribe(async event => {
            if (event.type === 'deleted') {
                return;
            }
            try {
                const defaultChannel = await this.channelService.getDefaultChannel(
                    event.ctx,
                );
                this.validateProductListingSync(
                    event.ctx,
                    event.entity,
                    defaultChannel.id,
                );
            } catch (err) {
                // Async detection/reconciliation only: log and continue.
                // The sync write boundary is the primary enforcement.
                Logger.error(
                    `Product listing validation failed for product ${event.entity.id}: ${err instanceof Error ? err.message : String(err)}`,
                    'ServiceProductValidator',
                );
            }
        });

        this.eventBus.ofType(ProductVariantEvent).subscribe(async event => {
            if (event.type === 'deleted') {
                return;
            }
            for (const variant of event.entity) {
                try {
                    const defaultChannel = await this.channelService.getDefaultChannel(
                        event.ctx,
                    );
                    this.validateVariantListingSync(
                        event.ctx,
                        variant,
                        defaultChannel.id,
                    );
                } catch (err) {
                    // Async detection/reconciliation only: log and continue.
                    Logger.error(
                        `Product variant listing validation failed for variant ${variant.id}: ${err instanceof Error ? err.message : String(err)}`,
                        'ServiceProductValidator',
                    );
                }
            }
        });
    }

    async validateProductEvent(ctx: RequestContext, product: Product): Promise<void> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const isDefaultChannelContext = String(ctx.channelId) === String(defaultChannel.id);

        const loadedProduct = await this.connection.getRepository(ctx, Product).findOne({
            where: { id: product.id },
            relations: { channels: { seller: true }, variants: true },
        });
        if (!loadedProduct) {
            return;
        }

        const sellerChannels = (loadedProduct.channels ?? []).filter(
            ch => String(ch.id) !== String(defaultChannel.id) && ch.seller != null,
        );

        if (sellerChannels.length > 1) {
            throw new UserInputError(
                'A marketplace listing cannot belong to multiple seller Channels.',
            );
        }

        const ownerChannel = sellerChannels[0];
        if (!isDefaultChannelContext && ownerChannel && String(ownerChannel.id) !== String(ctx.channelId)) {
            throw new ForbiddenError();
        }

        const cf = loadedProduct.customFields ?? {};
        if (ownerChannel && cf.ownerChannelId !== Number(ownerChannel.id)) {
            await this.connection.getRepository(ctx, Product).update(
                { id: loadedProduct.id },
                {
                    customFields: {
                        ...cf,
                        ownerChannelId: Number(ownerChannel.id),
                    },
                },
            );
        }

        if (!ownerChannel?.seller) {
            return;
        }

        const classification =
            cf.serviceClassification ?? ServiceClassification.PREPAID_SERVICE;
        const deliveryMode = cf.deliveryMode ?? DeliveryMode.LIVE_SESSION;
        const pricingDisplayMode = cf.pricingDisplayMode ?? PricingDisplayMode.FIXED;
        const firstVariant = loadedProduct.variants?.[0];

        const allowedClassifications = this.categoryService
            ? await this.categoryService.getAllowedClassificationsForSeller(
                  ctx,
                  ownerChannel.seller,
              )
            : null;

        const { normalizedPostpaidNotice } = this.listingPolicy.validate({
            seller: ownerChannel.seller,
            enabled: loadedProduct.enabled,
            serviceClassification: classification,
            deliveryMode,
            pricingDisplayMode,
            indicativePriceText: cf.indicativePriceText,
            postpaidNotice: cf.postpaidNotice,
            digitalAssetReference: firstVariant?.customFields?.digitalAssetReference,
            allowedClassifications,
        });

        if (
            classification === ServiceClassification.POSTPAID_SERVICE &&
            normalizedPostpaidNotice &&
            cf.postpaidNotice !== normalizedPostpaidNotice
        ) {
            await this.connection.getRepository(ctx, Product).update(
                { id: loadedProduct.id },
                {
                    customFields: {
                        ...cf,
                        ownerChannelId: Number(ownerChannel.id),
                        postpaidNotice: normalizedPostpaidNotice,
                    },
                },
            );
        }
    }

    async validateVariantEvent(ctx: RequestContext, variant: ProductVariant): Promise<void> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const loadedVariant = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: variant.id },
            relations: {
                product: {
                    channels: { seller: true },
                },
            },
        });
        if (!loadedVariant?.product) {
            return;
        }

        const sellerChannel = (loadedVariant.product.channels ?? []).find(
            ch => String(ch.id) !== String(defaultChannel.id) && ch.seller != null,
        );
        if (!sellerChannel?.seller) {
            return;
        }

        const productCf = loadedVariant.product.customFields ?? {};
        const variantCf = loadedVariant.customFields ?? {};

        // Service classification and delivery mode are canonical on the Product. The variant
        // owns variant-specific concerns (price, stock, and the digital asset reference).
        const serviceClassification =
            productCf.serviceClassification ?? ServiceClassification.PREPAID_SERVICE;
        const deliveryMode =
            productCf.deliveryMode ?? DeliveryMode.LIVE_SESSION;
        const pricingDisplayMode =
            productCf.pricingDisplayMode ?? PricingDisplayMode.FIXED;

        const allowedClassifications = this.categoryService
            ? await this.categoryService.getAllowedClassificationsForSeller(
                  ctx,
                  sellerChannel.seller,
              )
            : null;

        this.listingPolicy.validate({
            seller: sellerChannel.seller,
            enabled: loadedVariant.enabled && loadedVariant.product.enabled,
            serviceClassification,
            deliveryMode,
            pricingDisplayMode,
            indicativePriceText: productCf.indicativePriceText,
            postpaidNotice: productCf.postpaidNotice,
            digitalAssetReference: variantCf.digitalAssetReference,
            trackInventory: loadedVariant.trackInventory,
            allowedClassifications,
        });
    }

    /**
     * Synchronous validation of a product listing. Throws UserInputError or
     * ForbiddenError if the listing is invalid. Intended to be called from the
     * write boundary (before a Product is persisted) so that invalid listings
     * cannot be saved. The EventBus listener below calls this for async
     * detection/reconciliation but is not the only enforcement mechanism.
     */
    validateProductListingSync(
        ctx: RequestContext,
        product: Product,
        defaultChannelId: string | number,
    ): void {
        const cf = product.customFields ?? {};

        const sellerChannels = (product.channels ?? []).filter(
            ch => String(ch.id) !== String(defaultChannelId) && ch.seller != null,
        );

        if (sellerChannels.length > 1) {
            throw new UserInputError(
                'A marketplace listing cannot belong to multiple seller Channels.',
            );
        }

        const ownerChannel = sellerChannels[0];
        if (!ownerChannel?.seller) {
            return; // Not a marketplace listing; nothing to validate.
        }

        const classification =
            cf.serviceClassification ?? ServiceClassification.PREPAID_SERVICE;
        const deliveryMode = cf.deliveryMode ?? DeliveryMode.LIVE_SESSION;
        const pricingDisplayMode = cf.pricingDisplayMode ?? PricingDisplayMode.FIXED;

        this.listingPolicy.validate({
            seller: ownerChannel.seller,
            enabled: product.enabled,
            serviceClassification: classification,
            deliveryMode,
            pricingDisplayMode,
            indicativePriceText: cf.indicativePriceText,
            postpaidNotice: cf.postpaidNotice,
            digitalAssetReference: undefined,
        });
    }

    /**
     * Synchronous validation of a product variant listing. Throws UserInputError
     * if the variant listing is invalid. See validateProductListingSync for
     * enforcement-boundary guidance.
     */
    validateVariantListingSync(
        ctx: RequestContext,
        variant: ProductVariant,
        defaultChannelId: string | number,
    ): void {
        const product = variant.product;
        if (!product) {
            return;
        }

        const sellerChannel = (product.channels ?? []).find(
            ch => String(ch.id) !== String(defaultChannelId) && ch.seller != null,
        );
        if (!sellerChannel?.seller) {
            return; // Not a marketplace listing; nothing to validate.
        }

        const productCf = product.customFields ?? {};
        const variantCf = variant.customFields ?? {};

        const serviceClassification =
            productCf.serviceClassification ?? ServiceClassification.PREPAID_SERVICE;
        const deliveryMode =
            productCf.deliveryMode ?? DeliveryMode.LIVE_SESSION;
        const pricingDisplayMode =
            productCf.pricingDisplayMode ?? PricingDisplayMode.FIXED;

        this.listingPolicy.validate({
            seller: sellerChannel.seller,
            enabled: variant.enabled && product.enabled,
            serviceClassification,
            deliveryMode,
            pricingDisplayMode,
            indicativePriceText: productCf.indicativePriceText,
            postpaidNotice: productCf.postpaidNotice,
            digitalAssetReference: variantCf.digitalAssetReference,
            trackInventory: variant.trackInventory,
        });
    }

    async resolveAuthoritativeListing(
        ctx: RequestContext,
        productId: ID,
        productVariantId?: ID | null,
    ): Promise<AuthoritativeListingResolution> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        const product = await this.connection.getRepository(ctx, Product).findOne({
            where: { id: productId },
            relations: {
                channels: { seller: true },
                variants: true,
            },
        });
        if (!product || product.deletedAt) {
            throw new EntityNotFoundError('Product', productId);
        }

        const sellerChannels = (product.channels ?? []).filter(
            ch => String(ch.id) !== String(defaultChannel.id) && ch.seller != null,
        );
        if (sellerChannels.length !== 1) {
            throw new UserInputError(
                'Service listing does not have a single authoritative seller Channel.',
            );
        }

        const channel = sellerChannels[0];
        const seller = channel.seller;
        if (!seller) {
            throw new UserInputError('Service listing seller could not be resolved.');
        }

        let variant: ProductVariant | null = null;
        if (productVariantId != null) {
            variant =
                (product.variants ?? []).find(
                    v => String(v.id) === String(productVariantId) && !v.deletedAt,
                ) ?? null;
            if (!variant) {
                throw new EntityNotFoundError('ProductVariant', productVariantId);
            }
        }

        const productCf = product.customFields ?? {};
        const variantCf = variant?.customFields ?? {};

        return {
            product,
            variant,
            channel,
            seller,
            // Service classification and delivery mode are canonical on the Product.
            serviceClassification:
                productCf.serviceClassification ?? ServiceClassification.PREPAID_SERVICE,
            deliveryMode: productCf.deliveryMode ?? DeliveryMode.LIVE_SESSION,
            pricingDisplayMode: productCf.pricingDisplayMode ?? PricingDisplayMode.FIXED,
        };
    }
}
