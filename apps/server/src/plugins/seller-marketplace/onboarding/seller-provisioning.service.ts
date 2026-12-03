import { Inject, Injectable } from '@nestjs/common';
import {
    Administrator,
    AdministratorService,
    Channel,
    ChannelService,
    ConfigService,
    ForbiddenError,
    ID,
    InternalServerError,
    isGraphQlErrorResult,
    Logger,
    Permission,
    RequestContext,
    RequestContextService,
    Role,
    RoleService,
    Seller,
    SellerService,
    TransactionalConnection,
    User,
    UserInputError,
    Zone,
} from '@vendure/core';
import crypto from 'crypto';

import {
    SellerStatus,
    VerificationTokenPurpose,
} from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { SellerLifecycleAudit } from '../entities/seller-lifecycle-audit.entity';
import {
    manageSellerDigitalDownloadsPermission,
    manageSellerEnquiriesPermission,
    manageSellerVerificationPermission,
    readSellerEnquiriesPermission,
    reportPostpaidCompletionPermission,
    reviewPostpaidCompletionDisputesPermission,
} from '../permissions';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { ContactTokenService } from './contact-token.service';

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

const SELLER_OWNER_BASE_PERMISSIONS: string[] = [
    Permission.Authenticated,
    Permission.ReadCatalog,
    Permission.CreateCatalog,
    Permission.UpdateCatalog,
    Permission.DeleteCatalog,
    Permission.ReadProduct,
    Permission.CreateProduct,
    Permission.UpdateProduct,
    Permission.DeleteProduct,
    Permission.ReadAsset,
    Permission.CreateAsset,
    Permission.UpdateAsset,
    Permission.DeleteAsset,
    Permission.ReadCollection,
    Permission.CreateCollection,
    Permission.UpdateCollection,
    Permission.DeleteCollection,
    Permission.ReadFacet,
    Permission.CreateFacet,
    Permission.UpdateFacet,
    Permission.ReadOrder,
    Permission.UpdateOrder,
    Permission.ReadShippingMethod,
    Permission.CreateShippingMethod,
    Permission.UpdateShippingMethod,
    Permission.ReadPaymentMethod,
    Permission.CreatePaymentMethod,
    Permission.UpdatePaymentMethod,
    Permission.ReadStockLocation,
    readSellerEnquiriesPermission.Permission,
    manageSellerEnquiriesPermission.Permission,
    reportPostpaidCompletionPermission.Permission,
    manageSellerDigitalDownloadsPermission.Permission,
];

const PORTAL_ONLY_PERMISSIONS = new Set<string>([
    Permission.SuperAdmin,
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
        private readonly contactTokenService: ContactTokenService,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    async registerSeller(
        ctx: RequestContext,
        input: RegisterMarketplaceSellerInput,
        options?: { allowWhenSelfRegistrationDisabled?: boolean; actorType?: 'SELLER' | 'PORTAL_ADMIN' },
    ): Promise<ProvisionedSellerResult> {
        if (!options?.allowWhenSelfRegistrationDisabled && !this.options.enableSelfRegistration) {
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

            // Vendure 3.8.2 ChannelService.create automatically assigns SuperAdmin and Customer roles.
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

            const actorAdministrator = options?.actorType === 'PORTAL_ADMIN'
                ? await this.administratorService.resolveActorAdministrator(ctx)
                : undefined;

            await this.connection.getRepository(txCtx, SellerLifecycleAudit).save(
                new SellerLifecycleAudit({
                    sellerId: seller.id,
                    channelId: channel.id,
                    actorAdministratorId: actorAdministrator?.id ?? administrator.id,
                    actorType: options?.actorType ?? 'SELLER',
                    previousStatus: null,
                    newStatus: SellerStatus.PENDING_CONTACT_VERIFICATION,
                    reason: 'Seller registered and Channel provisioned',
                    metadata: {
                        channelCode: channel.code,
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

        if (rawEmailToken && emailExpiresAt) {
            await this.dispatchEmailVerification(
                provisioned.seller.id,
                emailAddress,
                rawEmailToken,
                emailExpiresAt,
                businessName,
            );
        }

        return provisioned;
    }

    async findSellerChannel(ctx: RequestContext, sellerId: ID): Promise<Channel | null> {
        return this.connection.getRepository(ctx, Channel).findOne({
            where: { sellerId },
        });
    }

    async createSuperAdminContext(sourceCtx?: RequestContext): Promise<RequestContext> {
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
        const registered = new Set(this.roleService.getAllPermissions());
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

    private async dispatchEmailVerification(
        sellerId: ID,
        recipient: string,
        token: string,
        expiresAt: Date,
        sellerName: string,
    ): Promise<void> {
        if (this.options.notificationDispatcher) {
            await this.options.notificationDispatcher({
                type: 'EMAIL_VERIFICATION',
                recipient,
                tokenOrOtp: token,
                sellerName,
                expiresAt,
            });
            return;
        }

        Logger.verbose(
            `Verification email queued for sellerId=${String(sellerId)} (no notificationDispatcher configured)`,
            loggerCtx,
        );
    }
}
