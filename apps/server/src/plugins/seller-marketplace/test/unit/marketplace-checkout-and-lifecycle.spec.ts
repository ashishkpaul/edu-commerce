import {
    Administrator,
    Channel,
    ForbiddenError,
    Order,
    OrderLine,
    Product,
    ProductVariant,
    RequestContext,
    Role,
    Seller,
    ShippingLine,
    ShippingMethod,
    User,
    UserInputError,
    VendureEntity,
} from '@vendure/core';
import { DataSource, getMetadataArgsStorage, PrimaryGeneratedColumn } from 'typeorm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { SellerCategoryService } from '../../catalogue/seller-category.service';
import { SellerStatus, ServiceClassification } from '../../catalogue/service-classification';
import { MarketplaceStockAllocationStrategy } from '../../checkout/marketplace-stock-allocation.strategy';
import { MvOrderSellerStrategy } from '../../checkout/mv-order-seller.strategy';
import { marketplaceOrderProcess } from '../../checkout/order-transition.guard';
import { sellerScopedShippingEligibilityChecker } from '../../checkout/seller-scoped-shipping-eligibility.checker';
import { SellerShippingLineAssignmentStrategy } from '../../checkout/seller-shipping-line-assignment.strategy';
import { SellerApplication } from '../../entities/seller-application.entity';
import { SellerCategory } from '../../entities/seller-category.entity';
import { SellerLifecycleAudit } from '../../entities/seller-lifecycle-audit.entity';
import { ContactTokenService } from '../../onboarding/contact-token.service';
import { SellerProvisioningService } from '../../onboarding/seller-provisioning.service';
import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';
import { SellerVerificationService } from '../../onboarding/seller-verification.service';
import { resolveSellerMarketplaceOptions } from '../../seller-marketplace.options';
import { MarketplaceQuotaService } from '../../settings/marketplace-quota.service';

function makeSellerChannel(
    channelId: number,
    sellerOverrides: Partial<Seller['customFields']> = {},
): Channel {
    const seller = new Seller({
        id: channelId * 10,
        name: `Seller ${channelId}`,
        customFields: {
            status: SellerStatus.ACTIVE,
            emailVerified: true,
            phoneVerified: true,
            testIntegrationVerified: true,
            livePaymentsEnabled: true,
            shipFromPostalCode: '560001',
            shippingConfiguredAt: new Date(),
            ...sellerOverrides,
        },
    });
    return new Channel({
        id: channelId,
        code: `seller-${channelId}`,
        seller,
        sellerId: seller.id,
    });
}

function makeOrderLine(opts: {
    id: number;
    sellerChannel: Channel;
    classification?: ServiceClassification;
    priceWithTax?: number;
    shippingLineId?: number;
}): OrderLine {
    const product = new Product({
        id: opts.id * 100,
        channels: [opts.sellerChannel],
        customFields: {
            serviceClassification:
                opts.classification ?? ServiceClassification.PREPAID_SERVICE,
        },
    });
    const variant = new ProductVariant({
        id: opts.id * 10,
        sku: `SKU-${opts.id}`,
        product,
    });
    const line = new OrderLine({
        id: opts.id,
        productVariant: variant,
        sellerChannel: opts.sellerChannel,
        sellerChannelId: opts.sellerChannel.id,
        quantity: 1,
        shippingLineId: opts.shippingLineId,
    });
    const priceWithTax = opts.priceWithTax ?? 1000;
    Object.defineProperty(line, 'linePriceWithTax', {
        value: priceWithTax,
        configurable: true,
    });
    Object.defineProperty(line, 'proratedLinePriceWithTax', {
        value: priceWithTax,
        configurable: true,
    });
    return line;
}

describe('ADR-013 Multi-Seller Checkout, Stock Allocation & Shipping', () => {
    const defaultChannel = new Channel({ id: 1, code: '__default_channel__' });
    const fakeInjector = {
        get: (token: any) => {
            if (token === SellerReadinessPolicy) {
                return new SellerReadinessPolicy();
            }
            if (token?.name === 'EntityHydrator') {
                return { hydrate: vi.fn(async () => undefined) };
            }
            if (token?.name === 'ChannelService') {
                return { getDefaultChannel: vi.fn(async () => defaultChannel) };
            }
            return {};
        },
    } as any;

    it('MvOrderSellerStrategy attributes OrderLines and splits Default Channel Orders by seller Channel', async () => {
        const strategy = new MvOrderSellerStrategy();
        strategy.init(fakeInjector);

        const chA = makeSellerChannel(2);
        const chB = makeSellerChannel(3);
        const smA = new ShippingMethod({ id: 21, channels: [defaultChannel, chA] });
        const smB = new ShippingMethod({ id: 31, channels: [defaultChannel, chB] });
        const slA = new ShippingLine({ id: 201, shippingMethod: smA, shippingMethodId: 21 });
        const slB = new ShippingLine({ id: 301, shippingMethod: smB, shippingMethodId: 31 });

        const lineA = makeOrderLine({ id: 1, sellerChannel: chA, shippingLineId: 201 });
        const lineB = makeOrderLine({ id: 2, sellerChannel: chB, shippingLineId: 301 });

        const defaultCtx = new RequestContext({
            apiType: 'shop',
            channel: defaultChannel,
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });

        expect(await strategy.setOrderLineSellerChannel(defaultCtx, lineA)).toBe(chA);

        const aggOrder = new Order({
            id: 500,
            code: 'AGG-500',
            type: 'Regular' as any,
            state: 'PaymentSettled',
            lines: [lineA, lineB],
            shippingLines: [slA, slB],
        });

        const splits = await strategy.splitOrder(defaultCtx, aggOrder);
        expect(splits).toHaveLength(2);
        expect(splits[0]).toMatchObject({
            channelId: 2,
            state: 'PaymentSettled',
            lines: [lineA],
            shippingLines: [slA],
        });
        expect(splits[1]).toMatchObject({
            channelId: 3,
            state: 'PaymentSettled',
            lines: [lineB],
            shippingLines: [slB],
        });

        // Seller Channel context or Seller sub-order is never re-split
        const sellerCtx = new RequestContext({
            apiType: 'shop',
            channel: chA,
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });
        expect(await strategy.splitOrder(sellerCtx, aggOrder)).toEqual([]);
        expect(
            await strategy.splitOrder(
                defaultCtx,
                new Order({ ...aggOrder, type: 'Seller' as any }),
            ),
        ).toEqual([]);
    });

    it('sellerScopedShippingEligibilityChecker and SellerShippingLineAssignmentStrategy isolate seller shipping', async () => {
        await sellerScopedShippingEligibilityChecker.init(fakeInjector);
        const assignment = new SellerShippingLineAssignmentStrategy();
        assignment.init(fakeInjector);

        const chA = makeSellerChannel(2);
        const chB = makeSellerChannel(3);
        const methodA = new ShippingMethod({ id: 21, channels: [defaultChannel, chA] });
        const methodC = new ShippingMethod({ id: 41, channels: [defaultChannel, makeSellerChannel(4)] });
        const lineA = makeOrderLine({ id: 1, sellerChannel: chA, priceWithTax: 2500 });
        const lineB = makeOrderLine({ id: 2, sellerChannel: chB, priceWithTax: 500 });
        const order = new Order({ id: 600, lines: [lineA, lineB], subTotalWithTax: 3000 });

        const ctx = new RequestContext({
            apiType: 'shop',
            channel: defaultChannel,
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });

        expect(
            await sellerScopedShippingEligibilityChecker.check(
                ctx,
                order,
                [{ name: 'orderMinimum', value: '2000' }],
                methodA,
            ),
        ).toBe(true);
        expect(
            await sellerScopedShippingEligibilityChecker.check(
                ctx,
                order,
                [{ name: 'orderMinimum', value: '5000' }],
                methodA,
            ),
        ).toBe(false);
        expect(
            await sellerScopedShippingEligibilityChecker.check(
                ctx,
                order,
                [{ name: 'orderMinimum', value: '0' }],
                methodC,
            ),
        ).toBe(false);

        const slA = new ShippingLine({ id: 201, shippingMethod: methodA });
        const assigned = await assignment.assignShippingLineToOrderLines(ctx, slA, order);
        expect(assigned).toEqual([lineA]);
    });

    it('MarketplaceStockAllocationStrategy allocates once on Regular/Aggregate orders and skips OrderType.Seller', () => {
        const strategy = new MarketplaceStockAllocationStrategy();
        const ctx = RequestContext.empty();

        expect(
            strategy.shouldAllocateStock(
                ctx,
                'ArrangingPayment',
                'PaymentSettled',
                new Order({ type: 'Aggregate' as any }),
            ),
        ).toBe(true);
        expect(
            strategy.shouldAllocateStock(
                ctx,
                'ArrangingPayment',
                'PaymentAuthorized',
                new Order({ type: 'Regular' as any }),
            ),
        ).toBe(true);
        expect(
            strategy.shouldAllocateStock(
                ctx,
                'ArrangingPayment',
                'PaymentSettled',
                new Order({ type: 'Seller' as any }),
            ),
        ).toBe(false);
        expect(
            strategy.shouldAllocateStock(
                ctx,
                'AddingItems',
                'ArrangingPayment',
                new Order({ type: 'Aggregate' as any }),
            ),
        ).toBe(false);
    });

    it('marketplaceOrderProcess permits multi-seller Default Channel transitions with per-seller shipping and blocks Seller Channel mixing', async () => {
        marketplaceOrderProcess.init?.(fakeInjector);

        const chA = makeSellerChannel(2);
        const chB = makeSellerChannel(3);
        const smA = new ShippingMethod({ id: 21, channels: [defaultChannel, chA] });
        const slA = new ShippingLine({ id: 201, shippingMethod: smA, shippingMethodId: 21 });

        const linePhysicalA = makeOrderLine({
            id: 1,
            sellerChannel: chA,
            classification: ServiceClassification.PHYSICAL_GOODS,
            shippingLineId: 201,
        });
        const lineServiceB = makeOrderLine({
            id: 2,
            sellerChannel: chB,
            classification: ServiceClassification.PREPAID_SERVICE,
        });

        const defaultCtx = new RequestContext({
            apiType: 'shop',
            channel: defaultChannel,
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });

        const missingShipping = await marketplaceOrderProcess.onTransitionStart?.(
            'AddingItems',
            'ArrangingPayment',
            {
                ctx: defaultCtx,
                order: new Order({
                    id: 1,
                    type: 'Regular' as any,
                    lines: [linePhysicalA, lineServiceB],
                    shippingLines: [],
                }),
            } as any,
        );
        expect(missingShipping).toMatch(/shipping method is required/i);

        const validAggregate = await marketplaceOrderProcess.onTransitionStart?.(
            'AddingItems',
            'ArrangingPayment',
            {
                ctx: defaultCtx,
                order: new Order({
                    id: 1,
                    type: 'Regular' as any,
                    lines: [linePhysicalA, lineServiceB],
                    shippingLines: [slA],
                }),
            } as any,
        );
        expect(validAggregate).toBeUndefined();

        const sellerCtx = new RequestContext({
            apiType: 'shop',
            channel: chA,
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });
        const blockedSellerCtx = await marketplaceOrderProcess.onTransitionStart?.(
            'AddingItems',
            'ArrangingPayment',
            {
                ctx: sellerCtx,
                order: new Order({
                    id: 2,
                    type: 'Regular' as any,
                    lines: [linePhysicalA, lineServiceB],
                    shippingLines: [slA],
                }),
            } as any,
        );
        expect(blockedSellerCtx).toMatch(/do not belong to the active seller Channel/i);
    });
});

describe('Lifecycle Cleanup, Quotas, Categories & Role Reconciliation', () => {
    let dataSource: DataSource;

    beforeAll(() => {
        const hasId = getMetadataArgsStorage().columns.some(
            c => c.target === VendureEntity && c.propertyName === 'id',
        );
        if (!hasId) {
            PrimaryGeneratedColumn('increment')(VendureEntity.prototype, 'id');
        }
    });

    beforeEach(async () => {
        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [SellerApplication, SellerCategory, SellerLifecycleAudit],
            synchronize: true,
        });
        await dataSource.initialize();
    });

    afterEach(async () => {
        if (dataSource?.isInitialized) {
            await dataSource.destroy();
        }
        vi.restoreAllMocks();
    });

    function createConnectionAdapter(overrides: Record<string, any> = {}) {
        return {
            rawConnection: dataSource,
            getRepository: (ctxOrEntity: any, maybeEntity?: any) => {
                const entity = maybeEntity ?? ctxOrEntity;
                if (overrides[entity?.name]) {
                    return overrides[entity.name];
                }
                const manager = (ctxOrEntity as any)?.__txManager ?? dataSource.manager;
                return manager.getRepository(entity);
            },
            withTransaction: async (ctx: any, fn: (txCtx: any) => Promise<any>) =>
                dataSource.transaction(async manager => {
                    const txCtx = Object.assign(Object.create(ctx ?? {}), { __txManager: manager });
                    return fn(txCtx);
                }),
        } as any;
    }

    it('MarketplaceQuotaService reads defaults, updates via SettingsStore, and records audit logs', async () => {
        const store = new Map<string, any>();
        const defaultChannel = new Channel({ id: 1, code: '__default_channel__' });
        const settingsStoreService = {
            getMany: vi.fn(async (ctx: RequestContext, keys: string[]) => {
                const out: Record<string, any> = {};
                for (const key of keys) {
                    out[key] = store.get(`${String(ctx.channelId)}:${key}`);
                }
                return out;
            }),
            setMany: vi.fn(async (ctx: RequestContext, values: Record<string, any>) => {
                return Object.entries(values).map(([key, value]) => {
                    store.set(`${String(ctx.channelId)}:${key}`, value);
                    return { key, result: true };
                });
            }),
        } as any;

        const conn = createConnectionAdapter({
            Channel: { findOne: vi.fn(async () => defaultChannel) },
        });
        const quotaService = new MarketplaceQuotaService(
            conn,
            { getDefaultChannel: vi.fn(async () => defaultChannel) } as any,
            settingsStoreService,
            undefined,
            { resolveActorAdministrator: vi.fn(async () => ({ id: 9 })) } as any,
        );

        const ctx = new RequestContext({
            apiType: 'admin',
            channel: defaultChannel,
            authorizedAsOwnerOnly: false,
            isAuthorized: true,
            session: undefined,
        });

        const initial = await quotaService.getQuotaSettings(ctx);
        expect(initial).toEqual({
            channelId: 1,
            freeRoomDailyMinutes: 45,
            freeRoomMonthlyBudgetMinutes: 600,
            maxBbbRoomsPerSeller: 1,
            previewCapMinutes: 15,
        });

        const updated = await quotaService.updateQuotaSettings(ctx, {
            freeRoomDailyMinutes: 90,
            maxBbbRoomsPerSeller: 3,
        });
        expect(updated.freeRoomDailyMinutes).toBe(90);
        expect(updated.maxBbbRoomsPerSeller).toBe(3);

        const audits = await dataSource.getRepository(SellerLifecycleAudit).find();
        expect(audits).toHaveLength(1);
        expect(audits[0].reason).toContain('quota settings');
    });

    it('SellerCategoryService enforces active category validation and maxSellerCategories cap', async () => {
        const conn = createConnectionAdapter();
        const catService = new SellerCategoryService(
            conn,
            resolveSellerMarketplaceOptions({ maxSellerCategories: 2 }),
        );

        await catService.createCategory(RequestContext.empty(), {
            code: 'live-tutoring',
            name: 'Live Tutoring',
            facetIds: ['10'],
            collectionIds: ['20'],
            allowedClassifications: [ServiceClassification.PREPAID_SERVICE],
        });
        await catService.createCategory(RequestContext.empty(), {
            code: 'study-books',
            name: 'Study Books',
            facetIds: ['11'],
            collectionIds: ['21'],
        });
        await catService.createCategory(RequestContext.empty(), {
            code: 'archived-cat',
            name: 'Archived',
            isActive: false,
        });

        const ok = await catService.validateCategoryCodes(RequestContext.empty(), [
            'LIVE-TUTORING',
            'live-tutoring',
            'study-books',
        ]);
        expect(ok.normalizedCodes).toEqual(['live-tutoring', 'study-books']);

        await expect(
            catService.validateCategoryCodes(RequestContext.empty(), ['archived-cat']),
        ).rejects.toThrow(UserInputError);

        await catService.createCategory(RequestContext.empty(), {
            code: 'extra-cat',
            name: 'Extra',
        });
        await expect(
            catService.validateCategoryCodes(RequestContext.empty(), [
                'live-tutoring',
                'study-books',
                'extra-cat',
            ]),
        ).rejects.toThrow(/at most 2/);
    });

    it('SellerVerificationService suspends with session+role revocation, reactivates, deletes non-default sellers, and detects channel violations', async () => {
        const defaultChannel = new Channel({ id: 1, code: '__default_channel__', sellerId: 1 });
        const sellerChannel = new Channel({ id: 42, code: 'seller-42', sellerId: 20 });
        const seller = new Seller({
            id: 20,
            name: 'Disposed Studio',
            customFields: {
                status: SellerStatus.ACTIVE,
                contactEmail: 'owner@disposed.test',
                emailVerified: true,
                primaryChannelId: 42,
            },
        });
        const scopedRole = new Role({
            id: 7,
            code: 'seller-owner-seller-42-abcd',
            channels: [sellerChannel],
        });
        const user = new User({
            id: 55,
            identifier: 'owner@disposed.test',
            roles: [scopedRole],
        });
        const admin = new Administrator({ id: 66, user });

        const savedUsers: User[] = [];
        const conn = createConnectionAdapter({
            Seller: {
                findOne: vi.fn(async () => seller),
                update: vi.fn(async (_criteria: any, patch: any) => {
                    if (patch.customFields) seller.customFields = patch.customFields;
                    return { affected: 1 };
                }),
                delete: vi.fn(async () => ({ affected: 1 })),
            },
            Channel: {
                find: vi.fn(async (opts?: any) => {
                    const all = [defaultChannel, sellerChannel];
                    if (opts?.where?.sellerId !== undefined) {
                        return all.filter(ch => String(ch.sellerId) === String(opts.where.sellerId));
                    }
                    return all;
                }),
            },
            Role: {
                find: vi.fn(async () => [scopedRole]),
            },
            User: {
                createQueryBuilder: () => ({
                    innerJoin: () => ({
                        leftJoinAndSelect: () => ({
                            getMany: vi.fn(async () => [user]),
                        }),
                    }),
                }),
                save: vi.fn(async (u: User) => {
                    savedUsers.push(u);
                    return u;
                }),
                findOne: vi.fn(async () => user),
            },
            Administrator: {
                findOne: vi.fn(async () => admin),
            },
        });

        const deleteSessionsByUser = vi.fn(async () => undefined);
        const softDeleteAdmin = vi.fn(async () => ({ result: 'DELETED' as const }));
        const deleteRole = vi.fn(async () => ({ result: 'DELETED' as const }));
        const deleteChannel = vi.fn(async () => ({ result: 'DELETED' as const }));
        const deleteSeller = vi.fn(async () => ({ result: 'DELETED' as const }));
        const publishedEvents: any[] = [];

        const verification = new SellerVerificationService(
            conn,
            {
                getDefaultChannel: vi.fn(async () => defaultChannel),
                delete: deleteChannel,
            } as any,
            {
                resolveActorAdministrator: vi.fn(async () => ({ id: 1 })),
                softDelete: softDeleteAdmin,
            } as any,
            new ContactTokenService(conn),
            {} as any,
            new SellerReadinessPolicy(resolveSellerMarketplaceOptions()),
            { publish: vi.fn((ev: any) => publishedEvents.push(ev)) } as any,
            resolveSellerMarketplaceOptions(),
            { deleteSessionsByUser } as any,
            { delete: deleteRole } as any,
            undefined,
            undefined,
            { delete: deleteSeller } as any,
        );

        // Suspend revokes sessions, detaches scoped role, and emits SellerSuspendedEvent
        const suspended = await verification.suspendSeller(
            RequestContext.empty(),
            20,
            'Policy breach',
        );
        expect(suspended.status).toBe(SellerStatus.SUSPENDED);
        expect(deleteSessionsByUser).toHaveBeenCalledTimes(1);
        expect(user.roles).toHaveLength(0);
        expect(publishedEvents.some(e => e.constructor.name === 'SellerSuspendedEvent')).toBe(true);

        // Reactivate restores detached role and emits SellerReactivatedEvent
        const reactivated = await verification.reactivateSeller(
            RequestContext.empty(),
            20,
            'Resolved',
        );
        expect(reactivated.status).toBe(SellerStatus.ACTIVE);
        expect(user.roles).toHaveLength(1);
        expect(publishedEvents.some(e => e.constructor.name === 'SellerReactivatedEvent')).toBe(true);

        // Delete requires confirm=true
        await expect(
            verification.deleteSeller(RequestContext.empty(), 20, 'Cleanup', false),
        ).rejects.toThrow(UserInputError);

        // Delete removes role, admin, channel, seller, preserves audit, and emits SellerDeletedEvent
        const deleted = await verification.deleteSeller(
            RequestContext.empty(),
            20,
            'Spam cleanup',
            true,
        );
        expect(deleted).toMatchObject({
            deleted: true,
            sellerId: 20,
            deletedChannelIds: [42],
            deletedRoleIds: [7],
            deletedAdministratorIds: [66],
        });
        expect(softDeleteAdmin).toHaveBeenCalledWith(expect.anything(), 66);
        expect(deleteRole).toHaveBeenCalledWith(expect.anything(), 7);
        expect(deleteChannel).toHaveBeenCalledWith(expect.anything(), 42);
        expect(deleteSeller).toHaveBeenCalledWith(expect.anything(), 20);
        expect(publishedEvents.some(e => e.constructor.name === 'SellerDeletedEvent')).toBe(true);

        // Default seller/channel cannot be deleted
        conn.getRepository = (ctxOrEntity: any, maybeEntity?: any) => {
            const entity = maybeEntity ?? ctxOrEntity;
            if (entity === Channel) {
                return { find: vi.fn(async () => [defaultChannel]) };
            }
            return createConnectionAdapter({
                Seller: { findOne: vi.fn(async () => seller) },
            }).getRepository(ctxOrEntity, maybeEntity);
        };
        await expect(
            verification.deleteSeller(RequestContext.empty(), 1, 'Forbidden', true),
        ).rejects.toThrow(ForbiddenError);
    });

    it('SellerProvisioningService.reconcileSellerOwnerRoles strips CreateCatalog/CreateCollection/CreateFacet permissions', async () => {
        const legacyRole = new Role({
            id: 91,
            code: 'seller-owner-legacy-1234',
            permissions: ['Authenticated', 'CreateCatalog', 'CreateCollection', 'CreateFacet'] as any,
        });
        const updateRole = vi.fn(async (_ctx, input) => ({ ...legacyRole, ...input }));
        const conn = createConnectionAdapter({
            Role: { find: vi.fn(async () => [legacyRole]) },
        });
        const provisioning = new SellerProvisioningService(
            conn,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
            {
                getAllPermissions: () => [
                    'Authenticated',
                    'ReadCatalog',
                    'CreateCatalog',
                    'ReadProduct',
                    'CreateProduct',
                    'UpdateProduct',
                    'DeleteProduct',
                    'ReadAsset',
                    'CreateAsset',
                    'UpdateAsset',
                    'DeleteAsset',
                    'ReadCollection',
                    'CreateCollection',
                    'ReadFacet',
                    'CreateFacet',
                    'ReadOrder',
                    'UpdateOrder',
                    'ReadShippingMethod',
                    'CreateShippingMethod',
                    'UpdateShippingMethod',
                    'ReadPaymentMethod',
                    'ReadStockLocation',
                    'ReadTaxCategory',
                    'ReadZone',
                    'ReadCountry',
                ],
                update: updateRole,
            } as any,
            {} as any,
            {} as any,
            {} as any,
            new ContactTokenService(conn),
            { publish: vi.fn() } as any,
            resolveSellerMarketplaceOptions(),
        );

        const res = await provisioning.reconcileSellerOwnerRoles(RequestContext.empty());
        expect(res).toEqual({
            scannedRoles: 1,
            updatedRoles: 1,
            updatedRoleCodes: ['seller-owner-legacy-1234'],
        });
        expect(updateRole).toHaveBeenCalledTimes(1);
    });
});
