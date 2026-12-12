import {
    Channel,
    CurrencyCode,
    DefaultPasswordValidationStrategy,
    ForbiddenError,
    LanguageCode,
    Permission,
    RequestContext,
    Seller,
    User,
    VendureEntity,
} from '@vendure/core';
import { DataSource, getMetadataArgsStorage, PrimaryGeneratedColumn } from 'typeorm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    decryptVerificationToken,
} from '../../../../email/configuration/email.token-encryption';
import { SellerApplicationStatus, SellerStatus } from '../../catalogue/service-classification';
import { SellerApplication } from '../../entities/seller-application.entity';
import { SellerLifecycleAudit } from '../../entities/seller-lifecycle-audit.entity';
import { MarketplaceRateLimitGuard } from '../../guards/marketplace-rate-limit.guard';
import { ContactTokenService } from '../../onboarding/contact-token.service';
import { SellerApplicationService } from '../../onboarding/seller-application.service';
import { SellerProvisioningService } from '../../onboarding/seller-provisioning.service';
import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';
import { SellerVerificationService } from '../../onboarding/seller-verification.service';
import { SellerRegistrationResolver } from '../../api/shop-api/seller-registration.resolver';
import { resolveSellerMarketplaceOptions } from '../../seller-marketplace.options';

function createCtx(ip = '203.0.113.10'): RequestContext {
    return {
        req: { ip },
        channelId: 1,
    } as unknown as RequestContext;
}

describe('Seller onboarding security hardening (P0-1 .. P0-7, P1-1, P1-4, P1-5)', () => {
    let dataSource: DataSource;
    let publishedEvents: any[];
    let prevAppEnv: string | undefined;
    let prevEncKey: string | undefined;
    let prevOtpSecret: string | undefined;

    beforeAll(() => {
        const hasId = getMetadataArgsStorage().columns.some(
            c => c.target === VendureEntity && c.propertyName === 'id',
        );
        if (!hasId) {
            PrimaryGeneratedColumn('increment')(VendureEntity.prototype, 'id');
        }
    });

    beforeEach(async () => {
        prevAppEnv = process.env.APP_ENV;
        prevEncKey = process.env.EMAIL_TOKEN_ENCRYPTION_KEY;
        prevOtpSecret = process.env.OTP_HMAC_SECRET;

        process.env.APP_ENV = 'dev';
        process.env.EMAIL_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
        process.env.OTP_HMAC_SECRET = 'test-otp-hmac-secret-at-least-32-chars!!';

        publishedEvents = [];

        dataSource = new DataSource({
            type: 'better-sqlite3',
            database: ':memory:',
            entities: [SellerApplication, SellerLifecycleAudit],
            synchronize: true,
        });
        await dataSource.initialize();
    });

    afterEach(async () => {
        if (dataSource?.isInitialized) {
            await dataSource.destroy();
        }
        process.env.APP_ENV = prevAppEnv;
        process.env.EMAIL_TOKEN_ENCRYPTION_KEY = prevEncKey;
        process.env.OTP_HMAC_SECRET = prevOtpSecret;
        vi.restoreAllMocks();
    });

    function createConnectionAdapter(txSpy?: { commitCount: number; rollbackCount: number }) {
        const adapter: any = {
            rawConnection: dataSource,
            getRepository: (ctxOrEntity: any, maybeEntity?: any) => {
                const entity = maybeEntity ?? ctxOrEntity;
                const manager = (ctxOrEntity as any)?.__txManager ?? dataSource.manager;
                return manager.getRepository(entity);
            },
            withTransaction: async (ctx: any, fn: (txCtx: any) => Promise<any>) => {
                return dataSource.transaction(async manager => {
                    const txCtx = Object.assign(Object.create(ctx ?? {}), { __txManager: manager });
                    try {
                        const result = await fn(txCtx);
                        if (txSpy) txSpy.commitCount += 1;
                        return result;
                    } catch (err) {
                        if (txSpy) txSpy.rollbackCount += 1;
                        throw err;
                    }
                });
            },
        };
        return adapter;
    }

    function createApplicationHarness(opts?: {
        enableSellerApplications?: boolean;
        rateLimits?: any;
        failProvisioning?: boolean;
    }) {
        const connection = createConnectionAdapter();
        const configService = {
            authOptions: {
                passwordValidationStrategy: new DefaultPasswordValidationStrategy({
                    minLength: 8,
                    maxLength: 72,
                    regexp: /^(?=.*[A-Za-z])(?=.*\d).+$/,
                }),
            },
        } as any;
        const tokenService = new ContactTokenService(connection);
        const rateLimitGuard = new MarketplaceRateLimitGuard();
        const eventBus = {
            publish: vi.fn((ev: any) => publishedEvents.push(ev)),
        } as any;

        const provisioningService = {
            provisionFromApplication: vi.fn(async (_ctx: any, app: SellerApplication) => {
                if (opts?.failProvisioning) {
                    await dataSource.getRepository(SellerApplication).update(
                        { id: app.id as number },
                        {
                            status: SellerApplicationStatus.PROVISIONING_FAILED,
                            rejectionReason: 'Simulated failure',
                        },
                    );
                    throw new Error('Simulated provisioning failure');
                }
                await dataSource.getRepository(SellerApplication).update(
                    { id: app.id as number },
                    {
                        status: SellerApplicationStatus.PROVISIONED,
                        provisionedChannelId: 99,
                        provisionedAt: new Date(),
                    },
                );
                app.status = SellerApplicationStatus.PROVISIONED;
                return {
                    application: app,
                    channel: { id: 99, code: 'acme-studio' },
                };
            }),
        } as unknown as SellerProvisioningService;

        const resolvedOpts = resolveSellerMarketplaceOptions({
            isDev: true,
            enableSellerApplications: opts?.enableSellerApplications ?? true,
            rateLimits: opts?.rateLimits,
        });

        const service = new SellerApplicationService(
            connection,
            configService,
            tokenService,
            rateLimitGuard,
            eventBus,
            provisioningService,
            resolvedOpts,
        );

        return { service, tokenService, provisioningService };
    }

    it('P0-1 & P0-3 & P1-5: collects no password on start, overwrites stale pending application metadata, rotates publicToken, and encrypts OTP in event payload', async () => {
        const { service } = createApplicationHarness();

        const first = await service.startApplication(createCtx('198.51.100.1'), {
            businessName: 'Attacker Placeholder Name',
            emailAddress: 'Founder@Example.com',
            phone: '+919900001111',
            captchaToken: 'dev-bypass',
        });

        expect(first.publicToken).toBeTruthy();
        expect(first.status).toBe(SellerApplicationStatus.PENDING_OTP);
        expect(first.otpExpiresAt).toBeInstanceOf(Date);
        // 10-minute default TTL
        const ttlMs = (first.otpExpiresAt as Date).getTime() - Date.now();
        expect(ttlMs).toBeGreaterThan(8 * 60 * 1000);
        expect(ttlMs).toBeLessThanOrEqual(10 * 60 * 1000 + 2000);

        // Event payload carries encryptedOtp (NOT plaintext)
        expect(publishedEvents).toHaveLength(1);
        const otpEvent1 = publishedEvents[0];
        expect(otpEvent1.payload.encryptedOtp).toBeDefined();
        expect(otpEvent1.payload.rawOtp).toBeUndefined();
        const rawOtp1 = await decryptVerificationToken(otpEvent1.payload.encryptedOtp);
        expect(rawOtp1).toMatch(/^\d{6}$/);

        const stored1 = await dataSource.getRepository(SellerApplication).findOneOrFail({
            where: { id: Number(first.applicationId) },
        });
        expect(stored1.passwordHash).toBeNull();
        expect(stored1.publicTokenHash).toBeTruthy();
        expect(stored1.publicTokenHash).not.toBe(first.publicToken);

        // Real owner re-submits for same email — overwrites metadata and rotates publicToken
        const second = await service.startApplication(createCtx('198.51.100.2'), {
            businessName: 'Legit Academy',
            emailAddress: 'founder@example.com',
            phone: '+919900002222',
            captchaToken: 'dev-bypass',
        });

        expect(second.applicationId).toBe(first.applicationId);
        expect(second.publicToken).toBeTruthy();
        expect(second.publicToken).not.toBe(first.publicToken);

        const stored2 = await dataSource.getRepository(SellerApplication).findOneOrFail({
            where: { id: Number(second.applicationId) },
        });
        expect(stored2.businessName).toBe('Legit Academy');
        expect(stored2.phone).toBe('+919900002222');

        // P0-3: Old token (and guessed sequential IDs) cannot query status, resend, or verify
        expect(await service.getStatus(createCtx(), first.publicToken!)).toBeNull();
        expect(await service.getStatus(createCtx(), String(first.applicationId))).toBeNull();
        await expect(service.resendOtp(createCtx(), first.publicToken!)).rejects.toThrow();

        const rawOtp2 = await decryptVerificationToken(publishedEvents[1].payload.encryptedOtp);
        await expect(
            service.verifyOtp(createCtx(), rawOtp2, first.publicToken!, 'StrongPass9'),
        ).rejects.toThrow();

        // Current publicToken + valid OTP + strong password succeeds
        const verified = await service.verifyOtp(
            createCtx('198.51.100.3'),
            rawOtp2,
            second.publicToken!,
            'StrongPass9',
        );
        expect(verified.status).toBe(SellerApplicationStatus.PROVISIONED);
        expect(verified.provisionedChannelCode).toBe('acme-studio');
    });

    it('P0-2: persists failed OTP attempts outside transaction rollback and burns OTP after maxAttempts', async () => {
        const { service } = createApplicationHarness({
            rateLimits: {
                otpAttempt: { windowMs: 60_000, maxAttempts: 20 },
                verificationInitiation: { windowMs: 60_000, maxAttempts: 20 },
            },
        });

        const started = await service.startApplication(createCtx('198.51.100.11'), {
            businessName: 'Lockout School',
            emailAddress: 'lockout@example.com',
            captchaToken: 'dev-bypass',
        });
        const realOtp = await decryptVerificationToken(publishedEvents[0].payload.encryptedOtp);

        // 5 wrong OTP attempts each throw UserInputError AND persist attempt count
        for (let i = 1; i <= 5; i++) {
            await expect(
                service.verifyOtp(createCtx(`198.51.100.${20 + i}`), '000000', started.publicToken!, 'StrongPass9'),
            ).rejects.toThrow();

            const row = await dataSource.getRepository(SellerApplication).findOneOrFail({
                where: { id: Number(started.applicationId) },
            });
            expect(row.otpAttempts).toBe(i);
            if (i < 5) {
                expect(row.otpHash).toBeTruthy();
            } else {
                expect(row.otpHash).toBeNull();
            }
        }

        // 6th attempt even with the REAL OTP must fail
        await expect(
            service.verifyOtp(createCtx('198.51.100.30'), realOtp, started.publicToken!, 'StrongPass9'),
        ).rejects.toThrow(/No active OTP|Maximum OTP attempts/i);
    });

    it('P0-5: enforces password complexity policy on verifyOtp', async () => {
        const { service } = createApplicationHarness();
        const started = await service.startApplication(createCtx('198.51.100.40'), {
            businessName: 'Password Policy School',
            emailAddress: 'pw@example.com',
            captchaToken: 'dev-bypass',
        });
        const realOtp = await decryptVerificationToken(publishedEvents[0].payload.encryptedOtp);

        await expect(
            service.verifyOtp(createCtx('198.51.100.40'), realOtp, started.publicToken!, 'short1'),
        ).rejects.toThrow(/at least 8/i);

        await expect(
            service.verifyOtp(createCtx('198.51.100.40'), realOtp, started.publicToken!, 'onlyletters'),
        ).rejects.toThrow();

        // OTP was NOT burned by the rejected password check
        const ok = await service.verifyOtp(
            createCtx('198.51.100.40'),
            realOtp,
            started.publicToken!,
            'ValidPass99',
        );
        expect(ok.status).toBe(SellerApplicationStatus.PROVISIONED);
    });

    it('P0-4: enforces partial unique active email index and rolls back provisioning atomically while marking PROVISIONING_FAILED', async () => {
        // 1. Database partial unique index blocks concurrent active rows with same email
        const appRepo = dataSource.getRepository(SellerApplication);
        await appRepo.save(
            appRepo.create({
                businessName: 'Active Studio 1',
                email: 'unique@example.com',
                publicTokenHash: 'tok-1',
                status: SellerApplicationStatus.PENDING_OTP,
            }),
        );
        await expect(
            appRepo.save(
                appRepo.create({
                    businessName: 'Active Studio 2',
                    email: 'unique@example.com',
                    publicTokenHash: 'tok-2',
                    status: SellerApplicationStatus.PENDING_OTP,
                }),
            ),
        ).rejects.toThrow();

        // EXPIRED applications do not block a fresh active row for the same email
        await appRepo.update({ publicTokenHash: 'tok-1' }, { status: SellerApplicationStatus.EXPIRED });
        await expect(
            appRepo.save(
                appRepo.create({
                    businessName: 'Active Studio 3',
                    email: 'unique@example.com',
                    publicTokenHash: 'tok-3',
                    status: SellerApplicationStatus.PENDING_OTP,
                }),
            ),
        ).resolves.toMatchObject({ email: 'unique@example.com' });

        // 2. Real SellerProvisioningService rollback + PROVISIONING_FAILED transition
        const txSpy = { commitCount: 0, rollbackCount: 0 };
        const connection = createConnectionAdapter(txSpy);
        const appRow = await appRepo.save(
            appRepo.create({
                businessName: 'Rollback Academy',
                email: 'rollback@example.com',
                publicTokenHash: 'tok-rollback',
                status: SellerApplicationStatus.PROVISIONING,
            }),
        );

        const defaultChannel = new Channel({ id: 1, code: '__default_channel__', token: 'def', defaultLanguageCode: LanguageCode.en, availableLanguageCodes: [LanguageCode.en], defaultCurrencyCode: CurrencyCode.INR, availableCurrencyCodes: [CurrencyCode.INR], pricesIncludeTax: false, defaultTaxZone: { id: 1 } as any, defaultShippingZone: { id: 1 } as any });
        const mockUserRepo = {
            findOne: vi.fn(async () => new User({ id: 1, identifier: 'superadmin', roles: [] })),
            createQueryBuilder: vi.fn(),
        };
        const mockChannelRepo = {
            findOne: vi.fn(async () => defaultChannel),
        };
        const mockSellerRepo = {
            update: vi.fn(async () => ({ affected: 1 })),
        };
        const wrappedConn: any = {
            ...connection,
            rawConnection: {
                getRepository: (entity: any) => {
                    if (entity === User) return mockUserRepo;
                    if (entity === Channel) return mockChannelRepo;
                    if (entity === Seller) return mockSellerRepo;
                    return dataSource.getRepository(entity);
                },
                transaction: (...args: any[]) => (dataSource.transaction as any)(...args),
            },
            getRepository: (ctxOrEntity: any, maybeEntity?: any) => {
                const entity = maybeEntity ?? ctxOrEntity;
                if (entity === User) return mockUserRepo;
                if (entity === Channel) return mockChannelRepo;
                if (entity === Seller) return mockSellerRepo;
                return connection.getRepository(ctxOrEntity, maybeEntity);
            },
        };

        const roleService = {
            getAllPermissions: () => [
                ...Object.values(Permission),
                'ReadSellerEnquiries',
                'ManageSellerEnquiries',
                'ReportPostpaidCompletion',
                'ManageSellerDigitalDownloads',
            ],
            create: vi.fn(async (_ctx, input) => ({ id: 77, ...input })),
        } as any;

        const administratorService = {
            create: vi.fn(async (_ctx, input) => ({ id: 88, ...input })),
        } as any;

        const shippingMethodService = {
            getFulfillmentHandlers: () => [{ code: 'mixed-goods-services' }],
            create: vi.fn(async () => {
                throw new Error('Shipping provisioning boom');
            }),
        } as any;

        const provisioning = new SellerProvisioningService(
            wrappedConn,
            { authOptions: { superadminCredentials: { identifier: 'superadmin' } } } as any,
            { create: vi.fn(() => RequestContext.empty()) } as any,
            { create: vi.fn(async () => new Seller({ id: 55, name: 'Rollback Academy' })) } as any,
            { getDefaultChannel: vi.fn(async () => defaultChannel), create: vi.fn(async () => new Channel({ id: 66, code: 'rollback-academy' })) } as any,
            roleService,
            administratorService,
            shippingMethodService,
            { create: vi.fn(), assignStockLocationsToChannel: vi.fn() } as any,
            new ContactTokenService(wrappedConn),
            { publish: vi.fn() } as any,
            resolveSellerMarketplaceOptions(),
        );

        await expect(
            provisioning.provisionFromApplication(RequestContext.empty(), appRow, 'ValidPass99'),
        ).rejects.toThrow('Shipping provisioning boom');

        expect(txSpy.rollbackCount).toBe(1);
        expect(txSpy.commitCount).toBe(0);
        // Verified password was passed directly to AdministratorService.create inside transaction
        expect(administratorService.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                emailAddress: 'rollback@example.com',
                password: 'ValidPass99',
            }),
        );

        const failedApp = await appRepo.findOneOrFail({ where: { id: appRow.id } });
        expect(failedApp.status).toBe(SellerApplicationStatus.PROVISIONING_FAILED);
        expect(failedApp.rejectionReason).toContain('Shipping provisioning boom');

        // P1-1, P1-4, & ADR-012 §6: inspect seller owner permissions resolved by SellerProvisioningService
        const grantedRolePerms: string[] = roleService.create.mock.calls[0][1].permissions;
        expect(grantedRolePerms).toContain(Permission.ReadTaxCategory);
        expect(grantedRolePerms).toContain(Permission.ReadZone);
        expect(grantedRolePerms).toContain(Permission.ReadCountry);
        expect(grantedRolePerms).toContain(Permission.ReadCatalog);
        expect(grantedRolePerms).toContain(Permission.ReadCollection);
        expect(grantedRolePerms).toContain(Permission.ReadFacet);
        expect(grantedRolePerms).not.toContain(Permission.CreateCatalog);
        expect(grantedRolePerms).not.toContain(Permission.UpdateCatalog);
        expect(grantedRolePerms).not.toContain(Permission.DeleteCatalog);
        expect(grantedRolePerms).not.toContain(Permission.CreateCollection);
        expect(grantedRolePerms).not.toContain(Permission.UpdateCollection);
        expect(grantedRolePerms).not.toContain(Permission.DeleteCollection);
        expect(grantedRolePerms).not.toContain(Permission.CreateFacet);
        expect(grantedRolePerms).not.toContain(Permission.UpdateFacet);
        expect(grantedRolePerms).not.toContain(Permission.CreatePaymentMethod);
        expect(grantedRolePerms).not.toContain(Permission.UpdatePaymentMethod);
    });

    it('P0-6: allows suspended auto-provisioned seller (phoneVerified=false) to reactivate when requirePhoneVerification is false', async () => {
        const seller = new Seller({
            id: 301,
            name: 'Auto Seller',
            customFields: {
                status: SellerStatus.SUSPENDED,
                emailVerified: true,
                phoneVerified: false,
                primaryChannelId: 90,
            },
        });

        const connection = createConnectionAdapter();
        const mockSellerRepo = {
            findOne: vi.fn(async () => seller),
            update: vi.fn(async () => ({ affected: 1 })),
        };
        const wrappedConn: any = {
            ...connection,
            getRepository: (ctxOrEntity: any, maybeEntity?: any) => {
                const entity = maybeEntity ?? ctxOrEntity;
                if (entity === Seller) return mockSellerRepo;
                return connection.getRepository(ctxOrEntity, maybeEntity);
            },
        };

        const opts = resolveSellerMarketplaceOptions({ requirePhoneVerification: false });
        const verification = new SellerVerificationService(
            wrappedConn,
            {} as any,
            { resolveActorAdministrator: vi.fn(async () => ({ id: 1 })) } as any,
            new ContactTokenService(wrappedConn),
            {} as any,
            new SellerReadinessPolicy(opts),
            { publish: vi.fn() } as any,
            opts,
        );

        const view = await verification.reactivateSeller(RequestContext.empty(), 301, 'Restored');
        expect(view.status).toBe(SellerStatus.ACTIVE);
        expect(view.canPublishListings).toBe(true);
        expect(view.canAcceptPostpaidEnquiries).toBe(true);
    });

    it('P0-7: blocks legacy seller registration/email verify by default and honours kill switch', async () => {
        const resolver = new SellerRegistrationResolver(
            {} as any,
            {} as any,
            new SellerReadinessPolicy(),
            new MarketplaceRateLimitGuard(),
            resolveSellerMarketplaceOptions({ enableLegacySellerRegistration: false }),
        );

        await expect(
            resolver.registerMarketplaceSeller(createCtx(), {
                businessName: 'Blocked',
                firstName: 'A',
                lastName: 'B',
                emailAddress: 'blocked@example.com',
                contactPhone: '+919999999999',
                password: 'StrongPassword9',
            }),
        ).rejects.toThrow(ForbiddenError);

        await expect(resolver.verifySellerEmailToken(createCtx(), 'tok')).rejects.toThrow(
            ForbiddenError,
        );

        const { service } = createApplicationHarness({ enableSellerApplications: false });
        await expect(
            service.startApplication(createCtx(), {
                businessName: 'Killed App',
                emailAddress: 'killed@example.com',
                captchaToken: 'dev-bypass',
            }),
        ).rejects.toThrow(ForbiddenError);
    });
});
