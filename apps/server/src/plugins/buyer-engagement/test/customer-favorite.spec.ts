import { getMetadataArgsStorage } from 'typeorm';
import { Permission, UserInputError, ForbiddenError, CustomerEvent } from '@vendure/core';
import { PERMISSIONS_METADATA_KEY } from '@vendure/core/dist/api/decorators/allow.decorator';
import { getPluginAPIExtensions } from '@vendure/core/dist/plugin/plugin-metadata';
import { describe, expect, it, vi } from 'vitest';

import { FavoritesShopResolver } from '../api/favorites.resolver';
import { buyerEngagementShopApiSchema } from '../api/schema';
import { resolveBuyerEngagementOptions } from '../buyer-engagement.options';
import { BuyerEngagementPlugin } from '../buyer-engagement.plugin';
import { CustomerFavorite } from '../entities/customer-favorite.entity';
import { CustomerFavoriteService } from '../services/customer-favorite.service';
import { CustomerFavoriteCleanupSubscriber } from '../subscribers/customer-favorite-cleanup.subscriber';

describe('options', () => {
    it('uses safe defaults', () => {
        expect(resolveBuyerEngagementOptions()).toEqual({
            maxFavoritesPerCustomer: 500,
            defaultPageSize: 20,
            maxPageSize: 50,
        });
    });

    it('ignores invalid values so a bad env value cannot disable a limit', () => {
        for (const bad of [Number.NaN, 0, -5, 1.5, undefined]) {
            expect(resolveBuyerEngagementOptions({ maxFavoritesPerCustomer: bad as number }).maxFavoritesPerCustomer).toBe(500);
        }
        expect(resolveBuyerEngagementOptions({ maxFavoritesPerCustomer: 25 }).maxFavoritesPerCustomer).toBe(25);
    });

    it('never lets the default page size exceed the maximum page size', () => {
        const r = resolveBuyerEngagementOptions({ defaultPageSize: 100, maxPageSize: 30 });
        expect(r.defaultPageSize).toBe(30);
    });
});

describe('privacy by construction (ADR-004, DEC-070)', () => {
    it('exposes nothing on the Admin API', () => {
        expect(getPluginAPIExtensions([BuyerEngagementPlugin], 'admin')).toEqual([]);
        expect(getPluginAPIExtensions([BuyerEngagementPlugin], 'shop')).toHaveLength(1);
    });

    it('is not Channel-aware, so no Channel scoping can reach a favorite', () => {
        const relations = getMetadataArgsStorage()
            .relations.filter(r => r.target === CustomerFavorite)
            .map(r => r.propertyName)
            .sort();
        expect(relations).toEqual(['customer', 'product']);
        expect(relations).not.toContain('channels');
    });

    it('has a unique index on customer and product', () => {
        const unique = getMetadataArgsStorage().indices.filter(
            i => i.target === CustomerFavorite && i.unique,
        );
        expect(unique.map(i => i.columns)).toEqual([['customerId', 'productId']]);
    });

    it('has no query or field that counts how many Customers saved a Product', () => {
        const names: string[] = [];
        for (const def of buyerEngagementShopApiSchema.definitions as unknown as Array<{
            fields?: Array<{ name: { value: string } }>;
        }>) {
            for (const field of def.fields ?? []) {
                names.push(field.name.value);
            }
        }
        expect(names.sort()).toEqual(
            [
                'addFavorite',
                'createdAt',
                'favoriteProductIds',
                'favorites',
                'id',
                'items',
                'product',
                'productId',
                'removeFavorite',
                'skip',
                'take',
                'totalItems',
            ].sort(),
        );
        // totalItems is the size of the caller's own list, not a per-Product popularity figure.
        expect(names).not.toContain('customerId');
    });

    it('requires an authenticated user on every operation', () => {
        const proto = FavoritesShopResolver.prototype;
        for (const name of ['favorites', 'favoriteProductIds', 'addFavorite', 'removeFavorite'] as const) {
            expect(Reflect.getMetadata(PERMISSIONS_METADATA_KEY, proto[name])).toEqual([
                Permission.Authenticated,
            ]);
        }
    });
});

// ---- service ------------------------------------------------------------------------------------

function buildService(opts?: {
    activeUserId?: string | null;
    customer?: { id: string } | null;
    visible?: boolean;
    existing?: { id: string; customerId: string; productId: string } | null;
    savedCount?: number;
    maxFavorites?: number;
}) {
    const insert = {
        into: vi.fn().mockReturnThis(),
        values: vi.fn().mockReturnThis(),
        orIgnore: vi.fn().mockReturnThis(),
        execute: vi.fn().mockResolvedValue({}),
    };
    const listQb = {
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        andWhere: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        addOrderBy: vi.fn().mockReturnThis(),
        offset: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        getCount: vi.fn().mockResolvedValue(0),
        getMany: vi.fn().mockResolvedValue([]),
    };
    const productQb = {
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        andWhere: vi.fn().mockReturnThis(),
        getCount: vi.fn().mockResolvedValue(opts?.visible === false ? 0 : 1),
    };
    const inserted = { id: 'fav-1', customerId: 'cust-1', productId: 'p1' };
    const findOne = vi
        .fn()
        .mockResolvedValueOnce(opts?.existing ?? null)
        .mockResolvedValue(inserted);
    const favoriteRepo = {
        findOne,
        find: vi.fn().mockResolvedValue([{ productId: 'p1' }, { productId: 'p2' }]),
        count: vi.fn().mockResolvedValue(opts?.savedCount ?? 0),
        delete: vi.fn().mockResolvedValue({}),
        createQueryBuilder: vi.fn((alias?: string) => (alias ? listQb : { insert: () => insert })),
    };
    const productRepo = { createQueryBuilder: vi.fn(() => productQb) };
    const connection = {
        getRepository: vi.fn((_ctx: unknown, entity: unknown) =>
            entity === CustomerFavorite ? favoriteRepo : productRepo,
        ),
        rawConnection: { getRepository: vi.fn(() => favoriteRepo) },
    };
    const customerService = {
        findOneByUserId: vi
            .fn()
            .mockResolvedValue(opts?.customer === undefined ? { id: 'cust-1' } : opts.customer),
    };
    const productService = {
        findByIds: vi.fn().mockImplementation(async (_c: unknown, ids: string[]) =>
            ids.map(id => ({ id, name: `Product ${id}` })),
        ),
    };
    const options = resolveBuyerEngagementOptions({
        maxFavoritesPerCustomer: opts?.maxFavorites ?? 500,
    });
    const service = new CustomerFavoriteService(
        connection as never,
        customerService as never,
        productService as never,
        options,
    );
    const ctx = {
        channelId: '1',
        activeUserId: opts?.activeUserId === undefined ? 'user-1' : opts.activeUserId,
    } as never;
    return { service, ctx, insert, listQb, productQb, favoriteRepo, customerService, productService };
}

describe('CustomerFavoriteService: fails closed without a Customer session', () => {
    it('rejects an anonymous call on every operation and writes nothing', async () => {
        const h = buildService({ activeUserId: null });
        await expect(h.service.add(h.ctx, 'p1')).rejects.toThrow(ForbiddenError);
        await expect(h.service.remove(h.ctx, 'p1')).rejects.toThrow(ForbiddenError);
        await expect(h.service.list(h.ctx)).rejects.toThrow(ForbiddenError);
        await expect(h.service.listProductIds(h.ctx)).rejects.toThrow(ForbiddenError);
        expect(h.insert.execute).not.toHaveBeenCalled();
        expect(h.favoriteRepo.delete).not.toHaveBeenCalled();
    });

    it('rejects a logged-in user that has no Customer (for example an administrator)', async () => {
        const h = buildService({ customer: null });
        await expect(h.service.add(h.ctx, 'p1')).rejects.toThrow(ForbiddenError);
        await expect(h.service.list(h.ctx)).rejects.toThrow(ForbiddenError);
        expect(h.insert.execute).not.toHaveBeenCalled();
    });

    it('takes the Customer from the session, never from an argument', async () => {
        const h = buildService();
        await h.service.add(h.ctx, 'p1');
        expect(h.customerService.findOneByUserId).toHaveBeenCalledWith(h.ctx, 'user-1');
        expect(h.insert.values).toHaveBeenCalledWith({ customerId: 'cust-1', productId: 'p1' });
    });
});

describe('CustomerFavoriteService.add', () => {
    it('saves a visible Product with an insert that ignores a conflict', async () => {
        const h = buildService();
        const result = await h.service.add(h.ctx, 'p1');
        expect(h.insert.orIgnore).toHaveBeenCalledTimes(1);
        expect(h.insert.execute).toHaveBeenCalledTimes(1);
        expect(result.productId).toBe('p1');
        expect((result as unknown as { product: { name: string } }).product.name).toBe('Product p1');
    });

    it('refuses a Product that is not visible in the Channel, disabled or deleted', async () => {
        const h = buildService({ visible: false });
        await expect(h.service.add(h.ctx, 'p9')).rejects.toThrow(UserInputError);
        expect(h.insert.execute).not.toHaveBeenCalled();
        const conditions = [
            ...h.productQb.where.mock.calls,
            ...h.productQb.andWhere.mock.calls,
            ...h.productQb.innerJoin.mock.calls,
        ]
            .map(c => String(c[0]) + String(c[2] ?? ''))
            .join(' ');
        expect(conditions).toContain('product.deletedAt IS NULL');
        expect(conditions).toContain('product.enabled');
        expect(conditions).toContain('channel.id = :channelId');
    });

    it('adding a Product that is already saved inserts nothing, even at the cap', async () => {
        const h = buildService({
            existing: { id: 'fav-1', customerId: 'cust-1', productId: 'p1' },
            savedCount: 500,
        });
        const result = await h.service.add(h.ctx, 'p1');
        expect(result.id).toBe('fav-1');
        expect(h.insert.execute).not.toHaveBeenCalled();
    });

    it('enforces the per-Customer cap for a new Product', async () => {
        const h = buildService({ savedCount: 3, maxFavorites: 3 });
        await expect(h.service.add(h.ctx, 'p1')).rejects.toThrow(/at most 3/);
        expect(h.insert.execute).not.toHaveBeenCalled();
    });

    it('allows a new Product while under the cap', async () => {
        const h = buildService({ savedCount: 2, maxFavorites: 3 });
        await h.service.add(h.ctx, 'p1');
        expect(h.insert.execute).toHaveBeenCalledTimes(1);
    });
});

describe('CustomerFavoriteService.remove, list and listProductIds', () => {
    it('removes only the active Customer\'s row and is idempotent', async () => {
        const h = buildService();
        expect(await h.service.remove(h.ctx, 'p1')).toBe(true);
        expect(await h.service.remove(h.ctx, 'p1')).toBe(true);
        expect(h.favoriteRepo.delete).toHaveBeenCalledWith({ customerId: 'cust-1', productId: 'p1' });
    });

    it('cannot remove a favorite for a Product outside the active Channel (a seller storefront)', async () => {
        const h = buildService({ visible: false });
        // not an error and not a leak: the answer is the same as for a Product that is not saved
        expect(await h.service.remove(h.ctx, 'other-sellers-product')).toBe(true);
        expect(h.favoriteRepo.delete).not.toHaveBeenCalled();
        const joins = h.productQb.innerJoin.mock.calls.map(c => String(c[1]) + String(c[2])).join(' ');
        expect(joins).toContain('channel.id = :channelId');
    });

    it('lists with the visibility filters, scoped to the Customer and the active Channel', async () => {
        const h = buildService();
        await h.service.list(h.ctx, { skip: 5, take: 10 });
        const sql = [
            ...h.listQb.where.mock.calls,
            ...h.listQb.andWhere.mock.calls,
            ...h.listQb.innerJoin.mock.calls,
        ]
            .map(c => String(c[0]) + String(c[2] ?? ''))
            .join(' ');
        expect(sql).toContain('favorite.customerId = :customerId');
        expect(sql).toContain('product.deletedAt IS NULL');
        expect(sql).toContain('product.enabled = :enabled');
        expect(sql).toContain('channel.id = :channelId');
        expect(h.listQb.offset).toHaveBeenCalledWith(5);
        expect(h.listQb.limit).toHaveBeenCalledWith(10);
    });

    it('clamps the page size and negative offsets', async () => {
        const h = buildService();
        await h.service.list(h.ctx, { skip: -4, take: 100000 });
        expect(h.listQb.offset).toHaveBeenLastCalledWith(0);
        expect(h.listQb.limit).toHaveBeenLastCalledWith(50);
        await h.service.list(h.ctx, {});
        expect(h.listQb.limit).toHaveBeenLastCalledWith(20);
        await h.service.list(h.ctx, { take: 0 });
        expect(h.listQb.limit).toHaveBeenLastCalledWith(20);
    });

    it('returns saved product ids scoped to the active Channel and bounded by the cap', async () => {
        const h = buildService({ maxFavorites: 7 });
        h.listQb.getMany.mockResolvedValueOnce([{ productId: 'p1' }, { productId: 'p2' }]);
        expect(await h.service.listProductIds(h.ctx)).toEqual(['p1', 'p2']);
        expect(h.listQb.limit).toHaveBeenCalledWith(7);
        const sql = [
            ...h.listQb.where.mock.calls,
            ...h.listQb.andWhere.mock.calls,
            ...h.listQb.innerJoin.mock.calls,
        ]
            .map(c => String(c[0]) + String(c[2] ?? ''))
            .join(' ');
        // same Channel and visibility rules as the list, so a seller's storefront never sees other sellers' ids
        expect(sql).toContain('favorite.customerId = :customerId');
        expect(sql).toContain('channel.id = :channelId');
        expect(sql).toContain('product.enabled = :enabled');
        expect(sql).toContain('product.deletedAt IS NULL');
    });
});

describe('Customer deletion', () => {
    it('removes a deleted Customer\'s favorites, and swallows a failure', async () => {
        const removeAllForCustomer = vi.fn().mockResolvedValue(undefined);
        const subscriber = new CustomerFavoriteCleanupSubscriber({} as never, {
            removeAllForCustomer,
        } as never);
        await subscriber.handleDeleted('cust-9');
        expect(removeAllForCustomer).toHaveBeenCalledWith('cust-9');

        removeAllForCustomer.mockRejectedValueOnce(new Error('db down'));
        await expect(subscriber.handleDeleted('cust-9')).resolves.toBeUndefined();
    });

    it('listens for the Customer deleted event only', () => {
        const handlers: Array<(e: unknown) => void> = [];
        const eventBus = {
            ofType: vi.fn((type: unknown) => {
                expect(type).toBe(CustomerEvent);
                return { subscribe: (fn: (e: unknown) => void) => handlers.push(fn) };
            }),
        };
        const removeAllForCustomer = vi.fn().mockResolvedValue(undefined);
        new CustomerFavoriteCleanupSubscriber(eventBus as never, { removeAllForCustomer } as never).onModuleInit();
        handlers[0]({ type: 'updated', entity: { id: 'c1' } });
        handlers[0]({ type: 'created', entity: { id: 'c1' } });
        expect(removeAllForCustomer).not.toHaveBeenCalled();
        handlers[0]({ type: 'deleted', entity: { id: 'c1' } });
        expect(removeAllForCustomer).toHaveBeenCalledWith('c1');
    });
});
