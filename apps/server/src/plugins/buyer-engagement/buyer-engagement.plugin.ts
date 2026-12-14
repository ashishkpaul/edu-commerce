import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { FavoritesShopResolver } from './api/favorites.resolver';
import { buyerEngagementShopApiSchema } from './api/schema';
import {
    BuyerEngagementPluginOptions,
    ResolvedBuyerEngagementPluginOptions,
    resolveBuyerEngagementOptions,
} from './buyer-engagement.options';
import { BUYER_ENGAGEMENT_PLUGIN_OPTIONS } from './constants';
import { CustomerFavorite } from './entities/customer-favorite.entity';
import { CustomerFavoriteService } from './services/customer-favorite.service';
import { CustomerFavoriteCleanupSubscriber } from './subscribers/customer-favorite-cleanup.subscriber';

/**
 * Buyer-facing engagement features (ADR-004). Task 13.1 ships the first one: private Favorites,
 * the wishlist. Reviews (Tasks 13.2 to 13.5) will be added here later.
 *
 * Imports nothing from another custom plugin, and exports no service for other plugins to call.
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [CustomerFavorite],
    providers: [
        {
            provide: BUYER_ENGAGEMENT_PLUGIN_OPTIONS,
            useFactory: () => BuyerEngagementPlugin.options,
        },
        CustomerFavoriteService,
        CustomerFavoriteCleanupSubscriber,
    ],
    shopApiExtensions: {
        schema: buyerEngagementShopApiSchema,
        resolvers: [FavoritesShopResolver],
    },
    compatibility: '>=3.0.0',
})
export class BuyerEngagementPlugin {
    /** @internal */
    static options: ResolvedBuyerEngagementPluginOptions = resolveBuyerEngagementOptions();

    static init(options: BuyerEngagementPluginOptions = {}): Type<BuyerEngagementPlugin> {
        this.options = resolveBuyerEngagementOptions(options);
        return BuyerEngagementPlugin;
    }
}
