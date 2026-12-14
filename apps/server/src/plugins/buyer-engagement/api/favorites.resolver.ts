import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, Permission, RequestContext, Transaction } from '@vendure/core';

import { CustomerFavorite } from '../entities/customer-favorite.entity';
import { CustomerFavoriteService } from '../services/customer-favorite.service';

@Resolver()
export class FavoritesShopResolver {
    constructor(private readonly favoriteService: CustomerFavoriteService) {}

    @Query()
    @Allow(Permission.Authenticated)
    favorites(
        @Ctx() ctx: RequestContext,
        @Args() args: { options?: { skip?: number | null; take?: number | null } | null },
    ): Promise<{ items: CustomerFavorite[]; totalItems: number }> {
        return this.favoriteService.list(ctx, args.options ?? {});
    }

    @Query()
    @Allow(Permission.Authenticated)
    favoriteProductIds(@Ctx() ctx: RequestContext): Promise<ID[]> {
        return this.favoriteService.listProductIds(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Authenticated)
    addFavorite(
        @Ctx() ctx: RequestContext,
        @Args() args: { productId: ID },
    ): Promise<CustomerFavorite> {
        return this.favoriteService.add(ctx, args.productId);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.Authenticated)
    removeFavorite(@Ctx() ctx: RequestContext, @Args() args: { productId: ID }): Promise<boolean> {
        return this.favoriteService.remove(ctx, args.productId);
    }
}
