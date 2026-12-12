import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, Permission, RequestContext } from '@vendure/core';

import {
    CreateSellerCategoryInput,
    SellerCategoryService,
    UpdateSellerCategoryInput,
} from '../../catalogue/seller-category.service';
import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';
import { manageSellerCategoriesPermission } from '../../permissions';

@Resolver()
export class SellerCategoryAdminResolver {
    constructor(
        private readonly categoryService: SellerCategoryService,
        private readonly readinessPolicy: SellerReadinessPolicy,
    ) {}

    @Query()
    @Allow(manageSellerCategoriesPermission.Permission, Permission.Authenticated)
    async sellerCategories(
        @Ctx() ctx: RequestContext,
        @Args('includeInactive') includeInactive?: boolean,
    ) {
        const items = await this.categoryService.listCategories(
            ctx,
            Boolean(includeInactive),
        );
        return items.map(item => ({
            ...item,
            facetIds: item.facetIds ?? [],
            collectionIds: item.collectionIds ?? [],
        }));
    }

    @Mutation()
    @Allow(manageSellerCategoriesPermission.Permission)
    async createSellerCategory(
        @Ctx() ctx: RequestContext,
        @Args('input') input: CreateSellerCategoryInput,
    ) {
        const created = await this.categoryService.createCategory(ctx, input);
        return {
            ...created,
            facetIds: created.facetIds ?? [],
            collectionIds: created.collectionIds ?? [],
        };
    }

    @Mutation()
    @Allow(manageSellerCategoriesPermission.Permission)
    async updateSellerCategory(
        @Ctx() ctx: RequestContext,
        @Args('id') id: ID,
        @Args('input') input: UpdateSellerCategoryInput,
    ) {
        const updated = await this.categoryService.updateCategory(ctx, id, input);
        return {
            ...updated,
            facetIds: updated.facetIds ?? [],
            collectionIds: updated.collectionIds ?? [],
        };
    }

    @Mutation()
    @Allow(manageSellerCategoriesPermission.Permission)
    async updateSellerCategories(
        @Ctx() ctx: RequestContext,
        @Args('sellerId') sellerId: ID,
        @Args('categoryCodes') categoryCodes: string[],
    ) {
        const seller = await this.categoryService.updateSellerCategories(
            ctx,
            sellerId,
            categoryCodes,
        );
        return this.readinessPolicy.evaluate(seller);
    }

    /** On-demand version of the nightly reconcile task (ADR-012 §5). */
    @Mutation()
    @Allow(manageSellerCategoriesPermission.Permission)
    async reconcileSellerCategoryChannels(@Ctx() ctx: RequestContext) {
        return this.categoryService.reconcileAllSellerChannels(ctx);
    }
}
