import { Inject, Injectable, Optional } from '@nestjs/common';
import {
    Administrator,
    AdministratorService,
    Channel,
    ChannelService,
    CollectionService,
    ConfigService,
    EventBus,
    FacetService,
    ForbiddenError,
    ID,
    InternalServerError,
    isGraphQlErrorResult,
    LanguageCode,
    Logger,
    Permission,
    RequestContext,
    RequestContextService,
    Role,
    RoleService,
    Seller,
    SellerService,
    ShippingMethodService,
    StockLocationService,
    TransactionalConnection,
    User,
    UserInputError,
    Zone,
} from '@vendure/core';
import crypto from 'crypto';
import { Like } from 'typeorm';

import { SellerCategoryService } from '../catalogue/seller-category.service';
import {
    SellerApplicationStatus,
    SellerStatus,
    VerificationTokenPurpose,
} from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { SellerApplication } from '../entities/seller-application.entity';
import { SellerLifecycleAudit } from '../entities/seller-lifecycle-audit.entity';
import {
    manageSellerDigitalDownloadsPermission,
    manageSellerEnquiriesPermission,
    manageSellerPickupProfilePermission,
    manageSellerVerificationPermission,
    readSellerEnquiriesPermission,
    reportPostpaidCompletionPermission,
    reviewPostpaidCompletionDisputesPermission,
} from '../permissions';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ContactTokenService } from './contact-token.service';
import { SellerRegistrationEvent, SellerProvisionedEvent } from '../../../contracts/events/seller-events';
import {
    BBB_PORTAL_ONLY_PERMISSION_NAMES,
    BBB_SELLER_PERMISSION_NAMES,
} from '../../../contracts/permissions/bbb-permissions';
import { REVIEW_PERMISSION_NAMES } from '../../../contracts/permissions/review-permissions';
import { encryptVerificationToken } from '../../../email/configuration/email.token-encryption';

const loggerCtx = 'SellerProvisioningService';

export interface RegisterMarketplaceSellerInput {
    businessName: string;
    channelCode?: string;
    publicHeadline?: string;
    firstName: string;
    lastName: string;
    emailAddress: string;
    contactPhone: string;
    password: string;
}

export interface ProvisionedSellerResult {
    seller: Seller;
    channel: Channel;
    administrator: Administrator;
    role: Role;
}

export const SELLER_OWNER_BASE_PERMISSIONS: string[] = [
    Permission.Authenticated,
    Permission.ReadCatalog,
    Permission.ReadProduct,
    Permission.CreateProduct,
    Permission.UpdateProduct,
    Permission.DeleteProduct,
    Permission.ReadAsset,
    Permission.CreateAsset,
    Permission.UpdateAsset,
    Permission.DeleteAsset,
    Permission.ReadCollection,
    Permission.ReadFacet,
    Permission.ReadOrder,
    Permission.UpdateOrder,
    Permission.ReadShippingMethod,
    Permission.CreateShippingMethod,
    Permission.UpdateShippingMethod,
    Permission.ReadPaymentMethod,
    Permission.ReadStockLocation,
    Permission.ReadTaxCategory,
    Permission.ReadZone,
    Permission.ReadCountry,
    readSellerEnquiriesPermission.Permission,
    manageSellerEnquiriesPermission.Permission,
    reportPostpaidCompletionPermission.Permission,
    manageSellerDigitalDownloadsPermission.Permission,
    manageSellerPickupProfilePermission.Permission,
    // Reviews of the seller's own Channel (ADR-004, DEC-072). Granted by name, so this plugin does not
    // import ReviewsPlugin; `resolveSellerOwnerPermissions` drops a name that is not registered.
    // Remove `moderate` here to make sellers reply-only.
    REVIEW_PERMISSION_NAMES.read,
    REVIEW_PERMISSION_NAMES.moderate,
    REVIEW_PERMISSION_NAMES.reply,
    // The seller's own free room, allowance and meetings, read only (DEC-080). Granted by name, so this plugin does
    // not import BigBlueButtonPlugin. Servers and allowance corrections are portal only (below).
    ...BBB_SELLER_PERMISSION_NAMES,
];

export const PORTAL_ONLY_PERMISSIONS = new Set<string>([
    Permission.SuperAdmin,
    Permission.CreateCatalog,
    Permission.UpdateCatalog,
    Permission.DeleteCatalog,
    Permission.CreateCollection,
    Permission.UpdateCollection,
    Permission.DeleteCollection,
    Permission.CreateFacet,
    Permission.UpdateFacet,
    Permission.DeleteFacet,
    Permission.CreateChannel,
    Permission.UpdateChannel,
    Permission.DeleteChannel,
    Permission.CreateSeller,
    Permission.UpdateSeller,
    Permission.DeleteSeller,
    Permission.CreateAdministrator,
    Permission.UpdateAdministrator,
    Permission.DeleteAdministrator,
    manageSellerVerificationPermission.Permission,
    reviewPostpaidCompletionDisputesPermission.Permission,
    ...BBB_PORTAL_ONLY_PERMISSION_NAMES,
]);

@Injectable()
export class SellerProvisioningService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly configService: ConfigService,
        private readonly requestContextService: RequestContextService,
        private readonly sellerService: SellerService,
        private readonly channelService: ChannelService,
        private readonly roleService: RoleService,
        private readonly administratorService: AdministratorService,
        private readonly shippingMethodService: ShippingMethodService,
        private readonly stockLocationService: StockLocationService,
        private readonly contactTokenService: ContactTokenService,
        private readonly eventBus: EventBus,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
        @Optional() private readonly facetService?: FacetService,
        @Optional() private readonly collectionService?: CollectionService,
        @Optional() private readonly categoryService?: SellerCategoryService,
    ) {}

    async registerSeller(
        ctx: RequestContext,
        input: RegisterMarketplaceSellerInput,
    ): Promise<ProvisionedSellerResult> {
        if (!this.options.enableLegacySellerRegistration || !this.options.enableSelfRegistration) {
            throw new ForbiddenError();
        }

        const businessName = input.businessName.trim();
        const emailAddress = input.emailAddress.trim().toLowerCase();
        const contactPhone = input.contactPhone.trim();
        const firstName = input.firstName.trim();
        const lastName = input.lastName.trim();

        if (!businessName || !emailAddress || !contactPhone || !firstName || !lastName) {
            throw new UserInputError(
                'Business name, contact details, first name, and last name are required.',
            );
        }
        if (!input.password || input.password.length < 8) {
            throw new UserInputError('Password must be at least 8 characters long.');
        }

        const existingUser = await this.connection.rawConnection.getRepository(User).findOne({
            where: { identifier: emailAddress },
        });
        if (existingUser) {
            throw new UserInputError(
                'An administrator account with this email address already exists.',
            );
        }

        const existingAdmin = await this.connection.rawConnection
            .getRepository(Administrator)
            .findOne({
                where: { emailAddress },
            });
        if (existingAdmin) {
            throw new UserInputError(
                'An administrator account with this email address already exists.',
            );
        }

        const superAdminCtx = await this.createSuperAdminContext(ctx);
        let rawEmailToken: string | undefined;
        let emailExpiresAt: Date | undefined;

        const provisioned = await this.connection.withTransaction(superAdminCtx, async txCtx => {
            const defaultChannelRef = await this.channelService.getDefaultChannel(txCtx);
            const defaultChannel = await this.connection.getRepository(txCtx, Channel).findOne({
                where: { id: defaultChannelRef.id },
                relations: { defaultTaxZone: true, defaultShippingZone: true },
            });
            if (!defaultChannel) {
                throw new InternalServerError('Default Channel could not be resolved.');
            }

            let defaultTaxZoneId = defaultChannel.defaultTaxZone?.id;
            let defaultShippingZoneId = defaultChannel.defaultShippingZone?.id;
            if (!defaultTaxZoneId || !defaultShippingZoneId) {
                const fallbackZone = await this.connection
                    .getRepository(txCtx, Zone)
                    .findOne({ where: {} });
                if (!fallbackZone) {
                    throw new InternalServerError(
                        'Default tax/shipping Zone is missing; cannot provision seller Channel.',
                    );
                }
                defaultTaxZoneId = defaultTaxZoneId ?? fallbackZone.id;
                defaultShippingZoneId = defaultShippingZoneId ?? fallbackZone.id;
            }

            const baseSlug = this.slugifyCode(input.channelCode || businessName);
            const uniqueChannelCode = await this.resolveUniqueChannelCode(txCtx, baseSlug, Boolean(input.channelCode));
            const channelToken = `${uniqueChannelCode}-${crypto.randomBytes(4).toString('hex')}`;

            const seller = await this.sellerService.create(txCtx, {
                name: businessName,
                customFields: {
                    status: SellerStatus.PENDING_CONTACT_VERIFICATION,
                    contactEmail: emailAddress,
                    contactPhone,
                    emailVerified: false,
                    phoneVerified: false,
                    testIntegrationVerified: false,
                    liveCredentialsConfigured: false,
                    livePaymentsEnabled: false,
                    approvedAt: null,
                    statusReason: null,
                    publicHeadline: input.publicHeadline?.trim() || null,
                },
            });

            // Vendure 3.8.3 ChannelService.create automatically assigns SuperAdmin and Customer roles.
            const channelResult = await this.channelService.create(txCtx, {
                code: uniqueChannelCode,
                token: channelToken,
                sellerId: seller.id,
                defaultLanguageCode: defaultChannel.defaultLanguageCode,
                availableLanguageCodes: defaultChannel.availableLanguageCodes?.length
                    ? defaultChannel.availableLanguageCodes
                    : [defaultChannel.defaultLanguageCode],
                defaultCurrencyCode: defaultChannel.defaultCurrencyCode,
                availableCurrencyCodes: defaultChannel.availableCurrencyCodes?.length
                    ? defaultChannel.availableCurrencyCodes
                    : [defaultChannel.defaultCurrencyCode],
                defaultTaxZoneId,
                defaultShippingZoneId,
                pricesIncludeTax: defaultChannel.pricesIncludeTax,
                trackInventory: false,
            });

            if (isGraphQlErrorResult(channelResult)) {
                throw new UserInputError(channelResult.message);
            }
            const channel = channelResult;

            await this.connection.getRepository(txCtx, Seller).update(
                { id: seller.id },
                {
                    customFields: {
                        ...(seller.customFields ?? {}),
                        primaryChannelId: Number(channel.id),
                    },
                },
            );
            seller.customFields = {
                ...(seller.customFields ?? {}),
                primaryChannelId: Number(channel.id),
            };

            const validPermissions = this.resolveSellerOwnerPermissions();
            const roleCode = `seller-owner-${channel.code}-${crypto.randomBytes(2).toString('hex')}`;
            const role = await this.roleService.create(txCtx, {
                code: roleCode,
                description: `Channel-scoped owner role for ${businessName}`,
                channelIds: [channel.id],
                permissions: validPermissions as Permission[],
            });

            const administrator = await this.administratorService.create(txCtx, {
                firstName,
                lastName,
                emailAddress,
                password: input.password,
                roleIds: [role.id],
            });

            // 5. ShippingMethod — required for order fulfillment flows (ADR-008 §5, DEC-021)
            const shippingMethod = await this.provisionSellerShippingMethod(
                txCtx, channel.id, businessName,
            );

            // 6. StockLocation — required for stock/availability queries (ADR-008 §5, DEC-021)
            await this.provisionSellerStockLocation(txCtx, channel.id, businessName);

            await this.connection.getRepository(txCtx, SellerLifecycleAudit).save(
                new SellerLifecycleAudit({
                    sellerId: seller.id,
                    channelId: channel.id,
                    actorAdministratorId: administrator.id,
                    actorType: 'SELLER',
                    previousStatus: null,
                    newStatus: SellerStatus.PENDING_CONTACT_VERIFICATION,
                    reason: 'Seller registered and Channel provisioned',
                    metadata: {
                        channelCode: channel.code,
                        shippingMethodId: String(shippingMethod.id),
                    },
                }),
            );

            const issuedEmail = await this.contactTokenService.issueToken(txCtx, {
                sellerId: seller.id,
                purpose: VerificationTokenPurpose.EMAIL_VERIFICATION,
                targetIdentifier: emailAddress,
                ttlMinutes: this.options.emailVerificationTtlMinutes,
                maxAttempts: 5,
            });
            rawEmailToken = issuedEmail.rawToken;
            emailExpiresAt = issuedEmail.entity.expiresAt;

            return {
                seller,
                channel,
                administrator,
                role,
            };
        });

        // Publish email verification event AFTER the transaction has committed.
        // This ensures the token is durably stored before the email is sent.
        if (rawEmailToken && emailExpiresAt) {
            const encryptedToken = await encryptVerificationToken(rawEmailToken);
            this.eventBus.publish(
                new SellerRegistrationEvent(ctx, {
                    eventId: crypto.randomUUID(),
                    occurredAt: new Date().toISOString(),
                    sellerId: provisioned.seller.id,
                    recipientEmail: emailAddress,
                    sellerName: businessName,
                    channelId: provisioned.channel.id,
                    verificationUrl: `${this.options.storefrontUrl}/verify-email`,
                    encryptedVerificationToken: encryptedToken,
                    expiresAt: emailExpiresAt,
                }),
            );
        }

        return provisioned;
    }

    /**
     * Phase 2 (ADR-008): provision Seller/Channel/Role/Administrator from a claimed
     * SellerApplication. Runs in ONE database transaction (`txCtx`), hashes the password
     * natively via AdministratorService.create, marks the application PROVISIONED inside the
     * same transaction, and transitions to PROVISIONING_FAILED if any step throws.
     */
    async provisionFromApplication(
        ctx: RequestContext,
        application: SellerApplication,
        rawPassword: string,
    ): Promise<ProvisionedSellerResult & { application: SellerApplication }> {
        const { businessName, email } = application;

        if (!rawPassword || rawPassword.length < 8) {
            await this.markProvisioningFailed(application.id, 'Invalid password supplied at verification.');
            throw new UserInputError('Password must be at least 8 characters long.');
        }

        const nameParts = businessName.trim().split(/\s+/);
        const firstName = nameParts[0];
        const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : businessName;

        const superAdminCtx = await this.createSuperAdminContext(ctx);
        const provisionedAt = new Date();

        let provisioned: ProvisionedSellerResult & { application: SellerApplication };
        try {
            provisioned = await this.connection.withTransaction(superAdminCtx, async txCtx => {
                const defaultChannelRef = await this.channelService.getDefaultChannel(txCtx);
                const defaultChannel = await this.connection.getRepository(txCtx, Channel).findOne({
                    where: { id: defaultChannelRef.id },
                    relations: { defaultTaxZone: true, defaultShippingZone: true },
                });
                if (!defaultChannel) throw new InternalServerError('Default Channel could not be resolved.');

                let defaultTaxZoneId = defaultChannel.defaultTaxZone?.id;
                let defaultShippingZoneId = defaultChannel.defaultShippingZone?.id;
                if (!defaultTaxZoneId || !defaultShippingZoneId) {
                    const fallbackZone = await this.connection.getRepository(txCtx, Zone).findOne({ where: {} });
                    if (!fallbackZone) throw new InternalServerError('No Zone found for seller Channel.');
                    defaultTaxZoneId ??= fallbackZone.id;
                    defaultShippingZoneId ??= fallbackZone.id;
                }

                const baseSlug = this.slugifyCode(businessName);
                const uniqueChannelCode = await this.resolveUniqueChannelCode(txCtx, baseSlug, false);
                const channelToken = `${uniqueChannelCode}-${crypto.randomBytes(4).toString('hex')}`;

                // 1. Seller — ACTIVE immediately (email verified, phone optional per ADR-008)
                const categoryCodes = application.categoryCodes?.length
                    ? application.categoryCodes
                    : null;
                const seller = await this.sellerService.create(txCtx, {
                    name: businessName,
                    customFields: {
                        status: SellerStatus.ACTIVE,
                        contactEmail: email,
                        contactPhone: application.phone ?? '',
                        emailVerified: true,
                        phoneVerified: false,
                        testIntegrationVerified: false,
                        liveCredentialsConfigured: false,
                        livePaymentsEnabled: false,
                        approvedAt: provisionedAt,
                        statusReason: 'Auto-provisioned after email verification',
                        publicHeadline: null,
                        categoryCodes,
                    },
                });

                // 2. Channel
                const channelResult = await this.channelService.create(txCtx, {
                    code: uniqueChannelCode,
                    token: channelToken,
                    sellerId: seller.id,
                    defaultLanguageCode: defaultChannel.defaultLanguageCode,
                    availableLanguageCodes: defaultChannel.availableLanguageCodes?.length
                        ? defaultChannel.availableLanguageCodes
                        : [defaultChannel.defaultLanguageCode],
                    defaultCurrencyCode: defaultChannel.defaultCurrencyCode,
                    availableCurrencyCodes: defaultChannel.availableCurrencyCodes?.length
                        ? defaultChannel.availableCurrencyCodes
                        : [defaultChannel.defaultCurrencyCode],
                    defaultTaxZoneId,
                    defaultShippingZoneId,
                    pricesIncludeTax: defaultChannel.pricesIncludeTax,
                    trackInventory: false,
                });
                if (isGraphQlErrorResult(channelResult)) throw new UserInputError(channelResult.message);
                const channel = channelResult;

                await this.connection.getRepository(txCtx, Seller).update(
                    { id: seller.id },
                    {
                        customFields: {
                            ...(seller.customFields ?? {}),
                            primaryChannelId: Number(channel.id),
                            categoryCodes,
                        },
                    },
                );

                let categorySyncResult: {
                    assignedFacetIds: string[];
                    assignedCollectionIds: string[];
                } = { assignedFacetIds: [], assignedCollectionIds: [] };
                if (categoryCodes?.length && this.categoryService) {
                    const { categories } = await this.categoryService.validateCategoryCodes(
                        txCtx,
                        categoryCodes,
                    );
                    categorySyncResult = await this.categoryService.syncChannelForCategories(
                        txCtx,
                        channel.id,
                        categories,
                    );
                }

                // 3. Role
                const validPermissions = this.resolveSellerOwnerPermissions();
                const roleCode = `seller-owner-${channel.code}-${crypto.randomBytes(2).toString('hex')}`;
                const role = await this.roleService.create(txCtx, {
                    code: roleCode,
                    description: `Channel-scoped owner role for ${businessName}`,
                    channelIds: [channel.id],
                    permissions: validPermissions as Permission[],
                });

                // 4. Administrator — hashes rawPassword natively via Vendure PasswordHashingStrategy
                const administrator = await this.administratorService.create(txCtx, {
                    firstName,
                    lastName,
                    emailAddress: email,
                    password: rawPassword,
                    roleIds: [role.id],
                });

                // 4b. ShippingMethod — required for order fulfillment flows (ADR-008 §5, ADR-013 §3)
                const shippingMethod = await this.provisionSellerShippingMethod(
                    txCtx, channel.id, businessName, defaultChannel.id,
                );

                // 4c. StockLocation — required for stock/availability queries (ADR-008 §5, DEC-021)
                await this.provisionSellerStockLocation(txCtx, channel.id, businessName);

                // 5. Audit
                await this.connection.getRepository(txCtx, SellerLifecycleAudit).save(
                    new SellerLifecycleAudit({
                        sellerId: seller.id,
                        channelId: channel.id,
                        actorAdministratorId: administrator.id,
                        actorType: 'SYSTEM',
                        previousStatus: null,
                        newStatus: SellerStatus.ACTIVE,
                        reason: 'Auto-provisioned after email OTP verification (ADR-008)',
                        metadata: {
                            channelCode: channel.code,
                            applicationId: String(application.id),
                            shippingMethodId: String(shippingMethod.id),
                            categoryCodes,
                            assignedFacetIds: categorySyncResult.assignedFacetIds,
                            assignedCollectionIds: categorySyncResult.assignedCollectionIds,
                        },
                    }),
                );

                // 6. Mark application PROVISIONED inside the SAME transaction (`txCtx`)
                const txAppRepo = this.connection.getRepository(txCtx, SellerApplication);
                await txAppRepo.update(
                    { id: application.id as number },
                    {
                        status: SellerApplicationStatus.PROVISIONED,
                        provisionedChannelId: channel.id,
                        provisionedAt,
                        passwordHash: null,
                        rejectionReason: null,
                    },
                );

                application.status = SellerApplicationStatus.PROVISIONED;
                application.provisionedChannelId = channel.id;
                application.provisionedAt = provisionedAt;

                Logger.info(
                    `Application ${String(application.id)} provisioned → seller ${String(seller.id)}, channel ${channel.code}`,
                    loggerCtx,
                );

                return { seller, channel, administrator, role, application };
            });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            Logger.error(
                `Provisioning failed for application ${String(application.id)}: ${message}`,
                loggerCtx,
            );
            await this.markProvisioningFailed(application.id, message);
            throw err;
        }

        // Emit after transaction commit (ADR-009 ops notification)
        this.eventBus.publish(
            new SellerProvisionedEvent(ctx, {
                applicationId: String(application.id),
                sellerId: provisioned.seller.id,
                sellerName: businessName,
                channelId: provisioned.channel.id,
                channelCode: provisioned.channel.code,
                contactEmail: email,
                provisionedAt,
            }),
        );

        return provisioned;
    }

    private async markProvisioningFailed(applicationId: ID, reason: string): Promise<void> {
        try {
            await this.connection.rawConnection.getRepository(SellerApplication).update(
                { id: applicationId as number },
                {
                    status: SellerApplicationStatus.PROVISIONING_FAILED,
                    rejectionReason: reason.slice(0, 250),
                },
            );
        } catch (err) {
            Logger.error(
                `Failed to record PROVISIONING_FAILED state for application ${String(applicationId)}: ${err instanceof Error ? err.message : String(err)}`,
                loggerCtx,
            );
        }
    }

    async findSellerChannel(ctx: RequestContext, sellerId: ID): Promise<Channel | null> {
        return this.connection.getRepository(ctx, Channel).findOne({
            where: { sellerId },
        });
    }

    /**
     * Reconcile existing `seller-owner-*` roles to the narrowed permission set (ADR-012 §6).
     */
    async reconcileSellerOwnerRoles(ctx: RequestContext): Promise<{
        scannedRoles: number;
        updatedRoles: number;
        updatedRoleCodes: string[];
    }> {
        const expectedPermissions = this.resolveSellerOwnerPermissions();
        const expectedSorted = [...expectedPermissions].sort();

        const roles = await this.connection.getRepository(ctx, Role).find({
            where: { code: Like('seller-owner-%') },
        });

        const updatedRoleCodes: string[] = [];
        for (const role of roles) {
            const currentSorted = [...(role.permissions ?? [])].map(String).sort();
            const isIdentical =
                currentSorted.length === expectedSorted.length &&
                currentSorted.every((p, idx) => p === expectedSorted[idx]);
            if (isIdentical) {
                continue;
            }
            await this.roleService.update(ctx, {
                id: role.id,
                permissions: expectedPermissions as Permission[],
            });
            updatedRoleCodes.push(role.code);
        }

        return {
            scannedRoles: roles.length,
            updatedRoles: updatedRoleCodes.length,
            updatedRoleCodes,
        };
    }

    /**
     * Create a default ShippingMethod for the seller's Channel and assign it to both
     * the seller Channel and the Default Channel (ADR-013 §3) using `seller-scoped-shipping-eligibility`.
     */
    private async provisionSellerShippingMethod(
        ctx: RequestContext,
        channelId: ID,
        businessName: string,
        defaultChannelId?: ID,
    ) {
        const availableHandlers = this.shippingMethodService.getFulfillmentHandlers(ctx);
        const handlerCode = availableHandlers.some(h => h.code === 'manual-fulfillment')
            ? 'manual-fulfillment'
            : availableHandlers[0]?.code ?? 'manual-fulfillment';

        const checkers = this.shippingMethodService.getShippingEligibilityCheckers?.(ctx) ?? [];
        const checkerCode = checkers.some(
            c => c.code === 'seller-scoped-shipping-eligibility',
        )
            ? 'seller-scoped-shipping-eligibility'
            : 'default-shipping-eligibility-checker';

        const shippingMethod = await this.shippingMethodService.create(ctx, {
            code: `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-standard-shipping`,
            fulfillmentHandler: handlerCode,
            checker: {
                code: checkerCode,
                arguments: [{ name: 'orderMinimum', value: '0' }],
            },
            calculator: {
                code: 'default-shipping-calculator',
                arguments: [
                    { name: 'rate', value: '0' },
                    { name: 'includesTax', value: 'auto' },
                    { name: 'taxRate', value: '0' },
                ],
            },
            translations: [
                {
                    languageCode: LanguageCode.en,
                    name: 'Standard Shipping',
                    description: '',
                    customFields: {},
                },
            ],
        });

        await this.shippingMethodService.assignShippingMethodsToChannel(ctx, {
            channelId,
            shippingMethodIds: [shippingMethod.id],
        });

        if (defaultChannelId && String(defaultChannelId) !== String(channelId)) {
            await this.shippingMethodService.assignShippingMethodsToChannel(ctx, {
                channelId: defaultChannelId,
                shippingMethodIds: [shippingMethod.id],
            });
        }

        Logger.verbose(
            `ShippingMethod ${String(shippingMethod.id)} created with ${checkerCode} and assigned to seller channel ${String(channelId)}`,
            loggerCtx,
        );

        return shippingMethod;
    }

    /**
     * Create a StockLocation for the seller's Channel and assign it to that Channel.
     * Required for stock/availability queries on seller products (ADR-008 §5, DEC-021).
     */
    private async provisionSellerStockLocation(
        ctx: RequestContext,
        channelId: ID,
        businessName: string,
    ) {
        const stockLocation = await this.stockLocationService.create(ctx, {
            name: `${businessName} — Default Stock`,
            description: `Default stock location for ${businessName}`,
        });

        await this.stockLocationService.assignStockLocationsToChannel(ctx, {
            channelId,
            stockLocationIds: [stockLocation.id],
        });

        Logger.verbose(
            `StockLocation ${String(stockLocation.id)} created and assigned to channel ${String(channelId)}`,
            loggerCtx,
        );

        return stockLocation;
    }

    /**
     * System-level admin RequestContext for scheduled reconciliation work that must act across
     * Channels (no inbound request exists). Same identity as the provisioning flow.
     */
    async createSystemContext(): Promise<RequestContext> {
        return this.createSuperAdminContext();
    }

    private async createSuperAdminContext(sourceCtx?: RequestContext): Promise<RequestContext> {
        const { superadminCredentials } = this.configService.authOptions;
        const userRepo = this.connection.rawConnection.getRepository(User);

        let superAdminUser: User | null = null;
        if (superadminCredentials?.identifier) {
            superAdminUser = await userRepo.findOne({
                where: { identifier: superadminCredentials.identifier },
                relations: { roles: { channels: true } },
            });
        }

        if (!superAdminUser) {
            const superAdminRole = await this.roleService.getSuperAdminRole(sourceCtx);
            superAdminUser = await userRepo
                .createQueryBuilder('user')
                .innerJoinAndSelect('user.roles', 'role')
                .leftJoinAndSelect('role.channels', 'channel')
                .where('role.id = :roleId', { roleId: superAdminRole.id })
                .getOne();
        }

        if (!superAdminUser) {
            throw new InternalServerError(
                'Unable to resolve SuperAdmin user for marketplace provisioning.',
            );
        }

        return this.requestContextService.create({
            apiType: 'admin',
            user: superAdminUser,
            languageCode: sourceCtx?.languageCode,
        });
    }

    private resolveSellerOwnerPermissions(): string[] {
        // RoleService.getAllPermissions() lists only the core Permission enum; custom permissions registered by
        // plugins (ReadBbbRooms, review, enquiry, ...) live in authOptions.customPermissions and must be added.
        const registered = new Set<string>([
            ...this.roleService.getAllPermissions(),
            ...(this.configService.authOptions?.customPermissions ?? []).flatMap(definition =>
                definition.getMetadata().map(metadata => metadata.name),
            ),
        ]);
        return SELLER_OWNER_BASE_PERMISSIONS.filter(
            permission => registered.has(permission) && !PORTAL_ONLY_PERMISSIONS.has(permission),
        );
    }

    private async resolveUniqueChannelCode(
        ctx: RequestContext,
        baseSlug: string,
        explicitCodeRequested: boolean,
    ): Promise<string> {
        const channelRepo = this.connection.getRepository(ctx, Channel);
        const existing = await channelRepo.findOne({ where: { code: baseSlug } });
        if (!existing) {
            return baseSlug;
        }
        if (explicitCodeRequested) {
            throw new UserInputError(`Channel code "${baseSlug}" is already in use.`);
        }
        return `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;
    }

    private slugifyCode(raw: string): string {
        const normalized = raw
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40);
        return normalized || `seller-${crypto.randomBytes(3).toString('hex')}`;
    }
}
