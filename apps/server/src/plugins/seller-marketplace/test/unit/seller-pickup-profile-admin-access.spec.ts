import {
    Channel,
    DefaultEntityAccessControlStrategy,
    PERMISSIONS_METADATA_KEY,
    RequestContext,
} from '@vendure/core';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { describe, expect, it, vi } from 'vitest';

import { SellerPickupProfileAdminResolver } from '../../api/admin-api/seller-pickup-profile-admin.resolver';
import {
    manageSellerPickupProfilePermission,
    manageSellerVerificationPermission,
} from '../../permissions';
import {
    PORTAL_ONLY_PERMISSIONS,
    SELLER_OWNER_BASE_PERMISSIONS,
} from '../../onboarding/seller-provisioning.service';

/**
 * DEC-097: platform operators may read any seller's pickup profile from the Default Channel and may not change it.
 * The read is the existing `sellerPickupProfile(sellerId)` query. These tests pin its access rule and show that no
 * operator-side write exists, without any backend permission change.
 *
 * The access decision is made by Vendure's guard, which reads the `@Allow` metadata of the resolver method and asks
 * the configured entity access control strategy (the core default here, there is no custom one) about the request's
 * session. The tests run exactly that: the real metadata, the real strategy, a request context carrying the session.
 */

const PLATFORM_CHANNEL_ID = 1;
const SELLER_CHANNEL_ID = 5;

interface Holder {
    channelId: number;
    channelCode: string;
    permissions: string[];
}

function contextFor(options: { activeChannelId: number; activeChannelCode: string; holds?: Holder[] }): RequestContext {
    const session = options.holds
        ? {
              user: {
                  id: 7,
                  identifier: 'someone@example.test',
                  verified: true,
                  channelPermissions: options.holds.map(h => ({
                      id: h.channelId,
                      token: `token-${h.channelCode}`,
                      code: h.channelCode,
                      permissions: h.permissions,
                  })),
              },
          }
        : undefined;
    return new RequestContext({
        apiType: 'admin',
        channel: new Channel({ id: options.activeChannelId, code: options.activeChannelCode }),
        authorizedAsOwnerOnly: false,
        isAuthorized: false,
        // The strategy only reads `session.user.channelPermissions`; a full Session is not needed for this check.
        session: session as never,
    });
}

/** What Vendure's guard does for a resolver method: read `@Allow`, then ask the access control strategy. */
async function isAllowed(method: keyof SellerPickupProfileAdminResolver, ctx: RequestContext): Promise<boolean> {
    const permissions = Reflect.getMetadata(
        PERMISSIONS_METADATA_KEY,
        SellerPickupProfileAdminResolver.prototype[method],
    ) as string[] | undefined;
    expect(permissions, `${String(method)} must declare @Allow`).toBeDefined();
    return new DefaultEntityAccessControlStrategy().canAccess(ctx, permissions as never);
}

const platformOperator = () =>
    contextFor({
        activeChannelId: PLATFORM_CHANNEL_ID,
        activeChannelCode: DEFAULT_CHANNEL_CODE,
        holds: [
            {
                channelId: PLATFORM_CHANNEL_ID,
                channelCode: DEFAULT_CHANNEL_CODE,
                permissions: ['Authenticated', manageSellerVerificationPermission.Permission],
            },
        ],
    });

/** A seller owner holds the seller owner Role on its own Channel only. */
const sellerOwnerIn = (activeChannelId: number, activeChannelCode: string) =>
    contextFor({
        activeChannelId,
        activeChannelCode,
        holds: [
            {
                channelId: SELLER_CHANNEL_ID,
                channelCode: 'seller-5',
                permissions: [...SELLER_OWNER_BASE_PERMISSIONS],
            },
        ],
    });

describe('Pickup Profile Admin API access (DEC-097)', () => {
    describe('sellerPickupProfile(sellerId): the platform read', () => {
        it('allows a platform operator holding ManageSellerVerification in the Default Channel', async () => {
            await expect(isAllowed('sellerPickupProfile', platformOperator())).resolves.toBe(true);
        });

        it('denies a seller owner in its own Channel', async () => {
            await expect(
                isAllowed('sellerPickupProfile', sellerOwnerIn(SELLER_CHANNEL_ID, 'seller-5')),
            ).resolves.toBe(false);
        });

        it('denies a seller owner who sends a request to the Default Channel', async () => {
            // A seller Role exists only on the seller's Channel, so the Default Channel grants nothing.
            await expect(
                isAllowed('sellerPickupProfile', sellerOwnerIn(PLATFORM_CHANNEL_ID, DEFAULT_CHANNEL_CODE)),
            ).resolves.toBe(false);
        });

        it('denies an operator who holds only ManageSellerPickupProfile', async () => {
            const ctx = contextFor({
                activeChannelId: PLATFORM_CHANNEL_ID,
                activeChannelCode: DEFAULT_CHANNEL_CODE,
                holds: [
                    {
                        channelId: PLATFORM_CHANNEL_ID,
                        channelCode: DEFAULT_CHANNEL_CODE,
                        permissions: ['Authenticated', manageSellerPickupProfilePermission.Permission],
                    },
                ],
            });
            await expect(isAllowed('sellerPickupProfile', ctx)).resolves.toBe(false);
        });

        it('denies an operator who holds ManageSellerVerification on another Channel only', async () => {
            const ctx = contextFor({
                activeChannelId: SELLER_CHANNEL_ID,
                activeChannelCode: 'seller-5',
                holds: [
                    {
                        channelId: PLATFORM_CHANNEL_ID,
                        channelCode: DEFAULT_CHANNEL_CODE,
                        permissions: [manageSellerVerificationPermission.Permission],
                    },
                ],
            });
            await expect(isAllowed('sellerPickupProfile', ctx)).resolves.toBe(false);
        });

        it('denies a request without a session', async () => {
            const ctx = contextFor({ activeChannelId: PLATFORM_CHANNEL_ID, activeChannelCode: DEFAULT_CHANNEL_CODE });
            await expect(isAllowed('sellerPickupProfile', ctx)).resolves.toBe(false);
        });

        it('can never be held by a seller Role, because ManageSellerVerification is portal only', () => {
            expect(PORTAL_ONLY_PERMISSIONS.has(manageSellerVerificationPermission.Permission)).toBe(true);
            expect(SELLER_OWNER_BASE_PERMISSIONS).not.toContain(manageSellerVerificationPermission.Permission);
        });
    });

    describe('the seller self-service operations are unchanged', () => {
        it.each(['mySellerPickupProfile', 'upsertMySellerPickupProfile', 'setMySellerPickupCoordinates'] as const)(
            '%s needs ManageSellerPickupProfile, and the seller owner Role has it',
            async method => {
                const permissions = Reflect.getMetadata(
                    PERMISSIONS_METADATA_KEY,
                    SellerPickupProfileAdminResolver.prototype[method],
                );
                expect(permissions).toEqual([manageSellerPickupProfilePermission.Permission]);
                await expect(isAllowed(method, sellerOwnerIn(SELLER_CHANNEL_ID, 'seller-5'))).resolves.toBe(true);
            },
        );

        it('does not let a platform operator holding only ManageSellerVerification use them', async () => {
            for (const method of [
                'mySellerPickupProfile',
                'upsertMySellerPickupProfile',
                'setMySellerPickupCoordinates',
            ] as const) {
                await expect(isAllowed(method, platformOperator()), method).resolves.toBe(false);
            }
        });
    });

    it('offers platform operators no way to write a pickup profile: the only ManageSellerVerification operation is the read', () => {
        const proto = SellerPickupProfileAdminResolver.prototype as unknown as Record<string, unknown>;
        const operatorOperations = Object.getOwnPropertyNames(proto).filter(name => {
            if (name === 'constructor') return false;
            const permissions = Reflect.getMetadata(PERMISSIONS_METADATA_KEY, proto[name] as object) as
                | string[]
                | undefined;
            return permissions?.includes(manageSellerVerificationPermission.Permission);
        });
        expect(operatorOperations).toEqual(['sellerPickupProfile']);
    });

    describe('sellerPickupProfile resolver behaviour', () => {
        const stored = {
            id: 11,
            sellerId: 50,
            channelId: SELLER_CHANNEL_ID,
            contactName: 'Asha',
            contactPhone: '+919876543210',
            addressLine1: '1 Market Road',
            city: 'Bengaluru',
            district: 'Bengaluru Urban',
            stateCode: 'KA',
            postalCode: '560001',
            latitude: 12.97,
            longitude: 77.59,
        };

        function resolverWith(profile: unknown) {
            const service = {
                getForSeller: vi.fn().mockResolvedValue(profile),
                resolveSellerForActiveChannel: vi.fn(),
                upsertForSeller: vi.fn(),
                setCoordinates: vi.fn(),
            };
            return { service, resolver: new SellerPickupProfileAdminResolver(service as never) };
        }

        it("returns the named seller's profile from the Default Channel, with hasPickupPoint", async () => {
            const { resolver, service } = resolverWith(stored);
            const ctx = platformOperator();
            const view = await resolver.sellerPickupProfile(ctx, 50);
            expect(service.getForSeller).toHaveBeenCalledWith(ctx, 50);
            expect(view).toMatchObject({ sellerId: 50, postalCode: '560001', hasPickupPoint: true });
            // The read must not go through the active-Channel seller lookup, which refuses the Default Channel.
            expect(service.resolveSellerForActiveChannel).not.toHaveBeenCalled();
        });

        it('reports hasPickupPoint false when the seller has no coordinates', async () => {
            const { resolver } = resolverWith({ ...stored, latitude: null, longitude: null });
            await expect(resolver.sellerPickupProfile(platformOperator(), 50)).resolves.toMatchObject({
                hasPickupPoint: false,
            });
        });

        it('returns null for a seller without a pickup profile', async () => {
            const { resolver } = resolverWith(null);
            await expect(resolver.sellerPickupProfile(platformOperator(), 51)).resolves.toBeNull();
        });

        it('writes nothing', async () => {
            const { resolver, service } = resolverWith(stored);
            await resolver.sellerPickupProfile(platformOperator(), 50);
            expect(service.upsertForSeller).not.toHaveBeenCalled();
            expect(service.setCoordinates).not.toHaveBeenCalled();
        });
    });
});
