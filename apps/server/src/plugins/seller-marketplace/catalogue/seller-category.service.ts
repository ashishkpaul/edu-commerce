import { Inject, Injectable, Optional } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    AdministratorService,
    Channel,
    Collection,
    CollectionService,
    EntityNotFoundError,
    FacetService,
    ID,
    Logger,
    Product,
    RequestContext,
    Seller,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { In } from 'typeorm';

import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { SellerCategory } from '../entities/seller-category.entity';
import { SellerLifecycleAudit } from '../entities/seller-lifecycle-audit.entity';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { SellerStatus, ServiceClassification } from './service-classification';

export interface CreateSellerCategoryInput {
    code: string;
    name: string;
    description?: string | null;
    facetIds?: Array<string | number>;
    collectionIds?: Array<string | number>;
    allowedClassifications?: ServiceClassification[];
    isActive?: boolean;
    sortOrder?: number;
}

export interface UpdateSellerCategoryInput {
    name?: string;
    description?: string | null;
    facetIds?: Array<string | number>;
    collectionIds?: Array<string | number>;
    allowedClassifications?: ServiceClassification[] | null;
    isActive?: boolean;
    sortOrder?: number;
}

@Injectable()
export class SellerCategoryService {
    constructor(
        private readonly connection: TransactionalConnection,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
        @Optional() private readonly facetService?: FacetService,
        @Optional() private readonly collectionService?: CollectionService,
        @Optional() private readonly administratorService?: AdministratorService,
    ) {}

    async listCategories(ctx: RequestContext, includeInactive = false): Promise<SellerCategory[]> {
        const where = includeInactive ? {} : { isActive: true };
        return this.connection.getRepository(ctx, SellerCategory).find({
            where,
            order: { sortOrder: 'ASC', name: 'ASC' },
        });
    }

    async createCategory(
        ctx: RequestContext,
        input: CreateSellerCategoryInput,
    ): Promise<SellerCategory> {
        const code = input.code.trim().toLowerCase();
        const name = input.name.trim();
        if (!/^[a-z0-9][a-z0-9-_]{1,62}$/.test(code)) {
            throw new UserInputError(
                'Category code must be 2-63 lowercase alphanumeric, hyphen, or underscore characters.',
            );
        }
        if (!name) {
            throw new UserInputError('Category name is required.');
        }

        const repo = this.connection.getRepository(ctx, SellerCategory);
        const existing = await repo.findOne({ where: { code } });
        if (existing) {
            throw new UserInputError(`Seller category code "${code}" already exists.`);
        }

        const entity = repo.create({
            code,
            name,
            description: input.description?.trim() || null,
            facetIds: (input.facetIds ?? []).map(id => String(id)),
            collectionIds: (input.collectionIds ?? []).map(id => String(id)),
            allowedClassifications: input.allowedClassifications?.length
                ? Array.from(new Set(input.allowedClassifications))
                : null,
            isActive: input.isActive ?? true,
            sortOrder: input.sortOrder ?? 0,
        });
        return repo.save(entity);
    }

    async updateCategory(
        ctx: RequestContext,
        id: ID,
        input: UpdateSellerCategoryInput,
    ): Promise<SellerCategory> {
        const repo = this.connection.getRepository(ctx, SellerCategory);
        const category = await repo.findOne({ where: { id } });
        if (!category) {
            throw new EntityNotFoundError('SellerCategory', id);
        }

        if (input.name !== undefined) {
            const name = input.name.trim();
            if (!name) {
                throw new UserInputError('Category name cannot be empty.');
            }
            category.name = name;
        }
        if (input.description !== undefined) {
            category.description = input.description?.trim() || null;
        }
        if (input.facetIds !== undefined) {
            category.facetIds = input.facetIds.map(v => String(v));
        }
        if (input.collectionIds !== undefined) {
            category.collectionIds = input.collectionIds.map(v => String(v));
        }
        if (input.allowedClassifications !== undefined) {
            category.allowedClassifications = input.allowedClassifications?.length
                ? Array.from(new Set(input.allowedClassifications))
                : null;
        }
        if (input.isActive !== undefined) {
            category.isActive = input.isActive;
        }
        if (input.sortOrder !== undefined) {
            category.sortOrder = input.sortOrder;
        }

        return repo.save(category);
    }

    async validateCategoryCodes(
        ctx: RequestContext,
        rawCodes?: string[] | null,
        options?: { required?: boolean },
    ): Promise<{ normalizedCodes: string[]; categories: SellerCategory[] }> {
        const normalizedCodes = Array.from(
            new Set(
                (rawCodes ?? [])
                    .map(c => c.trim().toLowerCase())
                    .filter(Boolean),
            ),
        );

        if (normalizedCodes.length === 0) {
            if (options?.required) {
                throw new UserInputError('At least one seller category must be selected.');
            }
            return { normalizedCodes: [], categories: [] };
        }

        const maxAllowed = this.options.maxSellerCategories ?? 3;
        if (normalizedCodes.length > maxAllowed) {
            throw new UserInputError(
                `A seller may belong to at most ${maxAllowed} categories.`,
            );
        }

        const categories = await this.connection.getRepository(ctx, SellerCategory).find({
            where: { code: In(normalizedCodes), isActive: true },
        });
        if (categories.length !== normalizedCodes.length) {
            const foundSet = new Set(categories.map(c => c.code));
            const invalid = normalizedCodes.filter(c => !foundSet.has(c));
            throw new UserInputError(
                `Invalid or inactive seller category codes: ${invalid.join(', ')}`,
            );
        }

        return { normalizedCodes, categories };
    }

    async syncChannelForCategories(
        ctx: RequestContext,
        channelId: ID,
        categories: SellerCategory[],
    ): Promise<{ assignedFacetIds: string[]; assignedCollectionIds: string[] }> {
        const facetIds = Array.from(
            new Set(categories.flatMap(cat => cat.facetIds ?? []).filter(Boolean)),
        );
        const leafCollectionIds = Array.from(
            new Set(categories.flatMap(cat => cat.collectionIds ?? []).filter(Boolean)),
        );

        const assignedCollectionIds = await this.expandWithAncestors(ctx, leafCollectionIds);

        if (facetIds.length > 0 && this.facetService) {
            await this.facetService.assignFacetsToChannel(ctx, {
                channelId,
                facetIds,
            });
        }

        if (assignedCollectionIds.length > 0 && this.collectionService) {
            await this.collectionService.assignCollectionsToChannel(ctx, {
                channelId,
                collectionIds: assignedCollectionIds,
            });
        }

        return {
            assignedFacetIds: facetIds,
            assignedCollectionIds,
        };
    }

    async updateSellerCategories(
        ctx: RequestContext,
        sellerId: ID,
        categoryCodes: string[],
    ): Promise<Seller> {
        const { normalizedCodes, categories } = await this.validateCategoryCodes(
            ctx,
            categoryCodes,
            { required: true },
        );

        return this.connection.withTransaction(ctx, async txCtx => {
            const sellerRepo = this.connection.getRepository(txCtx, Seller);
            const seller = await sellerRepo.findOne({ where: { id: sellerId } });
            if (!seller) {
                throw new EntityNotFoundError('Seller', sellerId);
            }

            const channel = await this.connection.getRepository(txCtx, Channel).findOne({
                where: { sellerId: seller.id },
            });
            if (!channel) {
                throw new UserInputError(
                    'Seller does not have an assigned Channel for category synchronization.',
                );
            }

            const previousCodes = seller.customFields?.categoryCodes ?? [];
            const previousCategories = previousCodes.length
                ? await this.connection.getRepository(txCtx, SellerCategory).find({
                      where: { code: In(previousCodes) },
                  })
                : [];

            const nextFacetIds = new Set(
                categories.flatMap(c => c.facetIds ?? []).map(String),
            );
            const nextCollectionIds = new Set(
                await this.expandWithAncestors(
                    txCtx,
                    categories.flatMap(c => c.collectionIds ?? []).map(String),
                ),
            );

            const prevFacetIds = Array.from(
                new Set(previousCategories.flatMap(c => c.facetIds ?? []).map(String)),
            );
            const prevCollectionIds = Array.from(
                new Set(previousCategories.flatMap(c => c.collectionIds ?? []).map(String)),
            );

            const facetsToRemove = prevFacetIds.filter(id => !nextFacetIds.has(id));
            const collectionsToRemove = prevCollectionIds.filter(
                id => !nextCollectionIds.has(id),
            );

            await this.assertResourcesUnusedByChannelProducts(
                txCtx,
                channel.id,
                facetsToRemove,
                collectionsToRemove,
            );

            await this.syncChannelForCategories(txCtx, channel.id, categories);

            if (facetsToRemove.length > 0 && this.facetService) {
                await this.facetService.removeFacetsFromChannel(txCtx, {
                    channelId: channel.id,
                    facetIds: facetsToRemove,
                });
            }
            if (collectionsToRemove.length > 0 && this.collectionService) {
                await this.collectionService.removeCollectionsFromChannel(txCtx, {
                    channelId: channel.id,
                    collectionIds: collectionsToRemove,
                });
            }

            const updatedCustomFields = {
                ...(seller.customFields ?? {}),
                categoryCodes: normalizedCodes,
            };
            await sellerRepo.update(
                { id: seller.id },
                { customFields: updatedCustomFields },
            );
            seller.customFields = updatedCustomFields;

            const actorAdmin = this.administratorService
                ? await this.administratorService.resolveActorAdministrator(txCtx)
                : undefined;
            await this.connection.getRepository(txCtx, SellerLifecycleAudit).save(
                new SellerLifecycleAudit({
                    sellerId: seller.id,
                    channelId: channel.id,
                    actorAdministratorId: actorAdmin?.id ?? null,
                    actorType: 'PORTAL_ADMIN',
                    previousStatus: seller.customFields?.status ?? null,
                    newStatus:
                        seller.customFields?.status ?? SellerStatus.ACTIVE,
                    reason: 'Updated seller marketplace categories',
                    metadata: {
                        previousCategoryCodes: previousCodes,
                        newCategoryCodes: normalizedCodes,
                    },
                }),
            );

            return seller;
        });
    }

    /**
     * ADR-012 §5 propagation. A Facet assigned to a Channel brings the values that existed at that moment;
     * values and sub-collections added to the platform catalogue later do not follow on their own.
     * This re-applies every active category's Facets and Collections (with ancestors) to each seller Channel.
     * Assignment is idempotent in Vendure (already-assigned entities are skipped) and additive only:
     * removal stays the explicit, guarded path in `updateSellerCategories`.
     * One failing seller never blocks the others. Logs carry IDs and counts only.
     */
    async reconcileAllSellerChannels(
        ctx: RequestContext,
    ): Promise<{ scanned: number; synced: number; failed: number; skipped: number }> {
        const active = await this.connection
            .getRepository(ctx, SellerCategory)
            .find({ where: { isActive: true } });
        const byCode = new Map(active.map(c => [c.code, c]));

        const channels = await this.connection.getRepository(ctx, Channel).find({
            where: {},
            relations: { seller: true },
        });
        const sellerChannels = channels.filter(
            c => c.seller && c.sellerId != null && c.code !== DEFAULT_CHANNEL_CODE,
        );

        let synced = 0;
        let failed = 0;
        let skipped = 0;
        for (const channel of sellerChannels) {
            const codes: string[] = channel.seller?.customFields?.categoryCodes ?? [];
            const categories = codes
                .map(code => byCode.get(code))
                .filter((c): c is SellerCategory => Boolean(c));
            if (categories.length === 0) {
                skipped += 1;
                continue;
            }
            try {
                await this.syncChannelForCategories(ctx, channel.id, categories);
                synced += 1;
            } catch (err) {
                failed += 1;
                Logger.error(
                    `Category reconcile failed for channel ${String(channel.id)}: ${
                        err instanceof Error ? err.message : String(err)
                    }`,
                    'SellerCategoryReconcile',
                );
            }
        }
        return { scanned: sellerChannels.length, synced, failed, skipped };
    }

    async getAllowedClassificationsForSeller(
        ctx: RequestContext,
        seller: Seller,
    ): Promise<ServiceClassification[] | null> {
        const codes = seller.customFields?.categoryCodes ?? [];
        if (!codes.length) {
            return null;
        }
        const categories = await this.connection.getRepository(ctx, SellerCategory).find({
            where: { code: In(codes), isActive: true },
        });
        const restricted = categories.filter(c => c.allowedClassifications?.length);
        if (!restricted.length) {
            return null;
        }
        return Array.from(
            new Set(restricted.flatMap(c => c.allowedClassifications ?? [])),
        );
    }

    private async expandWithAncestors(
        ctx: RequestContext,
        collectionIds: string[],
    ): Promise<string[]> {
        if (!collectionIds.length || !this.collectionService) {
            return collectionIds;
        }
        const ordered: string[] = [];
        const seen = new Set<string>();
        const pushUnique = (id: ID) => {
            const key = String(id);
            if (!seen.has(key)) {
                seen.add(key);
                ordered.push(key);
            }
        };

        for (const id of collectionIds) {
            const ancestors: Collection[] = await this.collectionService
                .getAncestors(id, ctx)
                .catch(() => []);
            // Ancestors sorted root -> direct parent
            for (const ancestor of ancestors) {
                pushUnique(ancestor.id);
            }
            pushUnique(id);
        }

        return ordered;
    }

    private async assertResourcesUnusedByChannelProducts(
        ctx: RequestContext,
        channelId: ID,
        facetIds: string[],
        collectionIds: string[],
    ): Promise<void> {
        if (!facetIds.length && !collectionIds.length) {
            return;
        }

        if (facetIds.length) {
            const productWithFacet = await this.connection
                .getRepository(ctx, Product)
                .createQueryBuilder('product')
                .innerJoin('product.channels', 'channel', 'channel.id = :channelId', { channelId })
                .innerJoin('product.facetValues', 'fv')
                .innerJoin('fv.facet', 'facet')
                .where('product.deletedAt IS NULL')
                .andWhere('facet.id IN (:...facetIds)', { facetIds })
                .getOne();
            if (productWithFacet) {
                throw new UserInputError(
                    'Cannot remove a category whose Facets are still assigned to active products in the seller Channel.',
                );
            }
        }

        if (collectionIds.length) {
            const productWithCollection = await this.connection
                .getRepository(ctx, Product)
                .createQueryBuilder('product')
                .innerJoin('product.channels', 'channel', 'channel.id = :channelId', { channelId })
                .innerJoin('product.variants', 'variant')
                .innerJoin('variant.collections', 'collection')
                .where('product.deletedAt IS NULL')
                .andWhere('collection.id IN (:...collectionIds)', { collectionIds })
                .getOne();
            if (productWithCollection) {
                throw new UserInputError(
                    'Cannot remove a category whose Collections contain active products in the seller Channel.',
                );
            }
        }
    }
}
