import { Inject, Injectable } from '@nestjs/common';
import {
    CustomerService,
    ForbiddenError,
    ID,
    Product,
    ProductService,
    RequestContext,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';

import { BUYER_ENGAGEMENT_PLUGIN_OPTIONS } from '../constants';
import { ResolvedBuyerEngagementPluginOptions } from '../buyer-engagement.options';
import { CustomerFavorite } from '../entities/customer-favorite.entity';

export interface FavoriteListInput {
    skip?: number | null;
    take?: number | null;
}

/**
 * Private wishlist of a logged-in Customer (ADR-004, DEC-070).
 *
 * The Customer is always taken from the session (`ctx.activeUserId`), never from an argument, and
 * a missing session or a user without a Customer fails closed. Nothing here counts how many
 * Customers saved a Product, and nothing publishes an event a seller plugin could listen to.
 */
@Injectable()
export class CustomerFavoriteService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly customerService: CustomerService,
        private readonly productService: ProductService,
        @Inject(BUYER_ENGAGEMENT_PLUGIN_OPTIONS)
        private readonly options: ResolvedBuyerEngagementPluginOptions,
    ) {}

    /** Newest first. Products that are disabled, deleted or not in this Channel are left out, their rows are kept. */
    async list(
        ctx: RequestContext,
        input: FavoriteListInput = {},
    ): Promise<{ items: CustomerFavorite[]; totalItems: number }> {
        const customerId = await this.requireCustomerId(ctx);
        const skip = Math.max(0, Math.floor(Number(input.skip ?? 0)) || 0);
        const requested = Math.floor(Number(input.take ?? this.options.defaultPageSize));
        const take = Math.min(
            this.options.maxPageSize,
            Number.isFinite(requested) && requested > 0 ? requested : this.options.defaultPageSize,
        );

        const query = this.visibleFavoritesQuery(ctx, customerId);

        const totalItems = await query.getCount();
        const favorites = await query
            .orderBy('favorite.createdAt', 'DESC')
            .addOrderBy('favorite.id', 'DESC')
            .offset(skip)
            .limit(take)
            .getMany();

        return { items: await this.attachProducts(ctx, favorites), totalItems };
    }

    /**
     * Ids of the saved Products that are visible in the active Channel (at most the cap), so the
     * storefront can mark hearts. Scoped like `list`: on a seller's branded storefront it never
     * reveals Products of another seller or of the marketplace.
     */
    async listProductIds(ctx: RequestContext): Promise<ID[]> {
        const customerId = await this.requireCustomerId(ctx);
        const rows = await this.visibleFavoritesQuery(ctx, customerId)
            .orderBy('favorite.createdAt', 'DESC')
            .addOrderBy('favorite.id', 'DESC')
            .limit(this.options.maxFavoritesPerCustomer)
            .getMany();
        return rows.map(row => row.productId);
    }

    /** Idempotent: saving a Product that is already saved returns the existing row. */
    async add(ctx: RequestContext, productId: ID): Promise<CustomerFavorite> {
        const customerId = await this.requireCustomerId(ctx);
        if (!(await this.isProductVisible(ctx, productId))) {
            throw new UserInputError(`No Product with the id ${String(productId)} could be found`);
        }

        const repo = this.connection.getRepository(ctx, CustomerFavorite);
        let favorite = await repo.findOne({ where: { customerId, productId } });
        if (!favorite) {
            const saved = await repo.count({ where: { customerId } });
            if (saved >= this.options.maxFavoritesPerCustomer) {
                throw new UserInputError(
                    `You can save at most ${this.options.maxFavoritesPerCustomer} products. Remove one first.`,
                );
            }
            // ON CONFLICT DO NOTHING: two concurrent adds both succeed and leave one row, because
            // the unique index (customerId, productId) decides, not a read-then-write check.
            await repo
                .createQueryBuilder()
                .insert()
                .into(CustomerFavorite)
                .values({ customerId, productId })
                .orIgnore()
                .execute();
            favorite = await repo.findOne({ where: { customerId, productId } });
        }
        if (!favorite) {
            throw new UserInputError('The favorite could not be saved');
        }

        const [withProduct] = await this.attachProducts(ctx, [favorite]);
        if (!withProduct) {
            throw new UserInputError(`No Product with the id ${String(productId)} could be found`);
        }
        return withProduct;
    }

    /**
     * Idempotent: removing a Product that is not saved is not an error. Only Products that belong
     * to the active Channel can be removed, so a seller's storefront cannot change the buyer's
     * saved list for another seller. For any other Product this is a silent no-op, so it does not
     * reveal whether the Product is saved.
     */
    async remove(ctx: RequestContext, productId: ID): Promise<boolean> {
        const customerId = await this.requireCustomerId(ctx);
        if (await this.isProductInChannel(ctx, productId)) {
            await this.connection.getRepository(ctx, CustomerFavorite).delete({ customerId, productId });
        }
        return true;
    }

    /** Called when a Customer is deleted (see the subscriber). Not reachable from the API. */
    async removeAllForCustomer(customerId: ID): Promise<void> {
        await this.connection.rawConnection.getRepository(CustomerFavorite).delete({ customerId });
    }

    private async requireCustomerId(ctx: RequestContext): Promise<ID> {
        if (!ctx.activeUserId) {
            throw new ForbiddenError();
        }
        const customer = await this.customerService.findOneByUserId(ctx, ctx.activeUserId);
        if (!customer) {
            // A logged-in user that is not a Customer (for example an administrator on the Shop API).
            throw new ForbiddenError();
        }
        return customer.id;
    }

    /** The Customer's favorites whose Product is enabled, not deleted and in the active Channel. */
    private visibleFavoritesQuery(ctx: RequestContext, customerId: ID) {
        return this.connection
            .getRepository(ctx, CustomerFavorite)
            .createQueryBuilder('favorite')
            .innerJoin('favorite.product', 'product')
            .innerJoin('product.channels', 'channel', 'channel.id = :channelId', {
                channelId: ctx.channelId,
            })
            .where('favorite.customerId = :customerId', { customerId })
            .andWhere('product.deletedAt IS NULL')
            .andWhere('product.enabled = :enabled', { enabled: true });
    }

    private async isProductInChannel(ctx: RequestContext, productId: ID): Promise<boolean> {
        const count = await this.connection
            .getRepository(ctx, Product)
            .createQueryBuilder('product')
            .innerJoin('product.channels', 'channel', 'channel.id = :channelId', {
                channelId: ctx.channelId,
            })
            .where('product.id = :productId', { productId })
            .getCount();
        return count > 0;
    }

    private async isProductVisible(ctx: RequestContext, productId: ID): Promise<boolean> {
        const count = await this.connection
            .getRepository(ctx, Product)
            .createQueryBuilder('product')
            .innerJoin('product.channels', 'channel', 'channel.id = :channelId', {
                channelId: ctx.channelId,
            })
            .where('product.id = :productId', { productId })
            .andWhere('product.deletedAt IS NULL')
            .andWhere('product.enabled = :enabled', { enabled: true })
            .getCount();
        return count > 0;
    }

    private async attachProducts(
        ctx: RequestContext,
        favorites: CustomerFavorite[],
    ): Promise<CustomerFavorite[]> {
        if (favorites.length === 0) {
            return [];
        }
        const products = await this.productService.findByIds(
            ctx,
            favorites.map(favorite => favorite.productId),
        );
        const byId = new Map(products.map(product => [String(product.id), product]));
        const result: CustomerFavorite[] = [];
        for (const favorite of favorites) {
            const product = byId.get(String(favorite.productId));
            if (product) {
                favorite.product = product;
                result.push(favorite);
            }
        }
        return result;
    }
}
