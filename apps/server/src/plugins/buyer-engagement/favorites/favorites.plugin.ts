import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { FavoritesShopResolver } from './api/favorites.resolver';
import { favoritesShopApiSchema } from './api/schema';
import { FAVORITES_PLUGIN_OPTIONS } from './constants';
import { CustomerFavorite } from './entities/customer-favorite.entity';
import {
    FavoritesPluginOptions,
    ResolvedFavoritesPluginOptions,
    resolveFavoritesOptions,
} from './favorites.options';
import { CustomerFavoriteService } from './services/customer-favorite.service';
import { CustomerFavoriteCleanupSubscriber } from './subscribers/customer-favorite-cleanup.subscriber';

/**
 * A logged-in Customer's private Favorites, the wishlist (ADR-004, Task 13.1, DEC-070, DEC-071).
 *
 * Favorites are deliberately not Channel-aware and have no Admin API field and no permission, so no
 * administrator or seller Role can reach them. Shop API only. Independent of `ReviewsPlugin`: it shares
 * no entity, service or option with it.
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [CustomerFavorite],
    providers: [
        {
            provide: FAVORITES_PLUGIN_OPTIONS,
            useFactory: () => FavoritesPlugin.options,
        },
        CustomerFavoriteService,
        CustomerFavoriteCleanupSubscriber,
    ],
    shopApiExtensions: {
        schema: favoritesShopApiSchema,
        resolvers: [FavoritesShopResolver],
    },
    compatibility: '>=3.0.0',
})
export class FavoritesPlugin {
    /** @internal */
    static options: ResolvedFavoritesPluginOptions = resolveFavoritesOptions();

    static init(options: FavoritesPluginOptions = {}): Type<FavoritesPlugin> {
        this.options = resolveFavoritesOptions(options);
        return FavoritesPlugin;
    }
}
