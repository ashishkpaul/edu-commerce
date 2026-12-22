import {
    Channel,
    DefaultEntityAccessControlStrategy,
    PERMISSIONS_METADATA_KEY,
    RequestContext,
} from '@vendure/core';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { describe, expect, it, vi } from 'vitest';

import { enquiryListOptions } from '../../api/admin-api/enquiry-list-options';
import { PostpaidDisputeAdminResolver } from '../../api/admin-api/postpaid-dispute-admin.resolver';
import { ServiceEnquiryAdminResolver } from '../../api/admin-api/service-enquiry-admin.resolver';
import {
    readSellerEnquiriesPermission,
    reviewPostpaidCompletionDisputesPermission,
} from '../../permissions';

/**
 * DEC-098: `serviceEnquiries` and `disputedPostpaidEnquiries` return a `PaginatedList`, so Vendure adds sort and
 * filter `options` to them. They used to read only `skip` and `take`; these tests pin that `options` now reach the
 * list builder, that the older arguments still work, and that access is unchanged.
 */
describe('enquiryListOptions', () => {
    it('keeps the older skip and take working', () => {
        expect(enquiryListOptions({ skip: 50, take: 10 })).toMatchObject({ skip: 50, take: 10 });
    });

    it('defaults to the first 25', () => {
        expect(enquiryListOptions({})).toMatchObject({ skip: 0, take: 25 });
        expect(enquiryListOptions({ skip: null, take: null, options: null })).toMatchObject({ skip: 0, take: 25 });
    });

    it('caps take at 100, from either place', () => {
        expect(enquiryListOptions({ take: 5000 }).take).toBe(100);
        expect(enquiryListOptions({ options: { take: 5000 } }).take).toBe(100);
    });

    it('lets options win over the older arguments', () => {
        expect(enquiryListOptions({ skip: 1, take: 2, options: { skip: 30, take: 40 } })).toMatchObject({
            skip: 30,
            take: 40,
        });
        // A field missing from options falls back to the older argument.
        expect(enquiryListOptions({ skip: 7, take: 9, options: { take: 40 } })).toMatchObject({ skip: 7, take: 40 });
    });

    it('passes sort, filter and filterOperator through unchanged', () => {
        const sort = { buyerName: 'ASC' } as const;
        const filter = { status: { eq: 'NEW' }, _or: [{ buyerName: { contains: 'a' } }] };
        const result = enquiryListOptions({ options: { sort, filter, filterOperator: 'OR' } as never });
        expect(result.sort).toEqual(sort);
        expect(result.filter).toEqual(filter);
        expect(result.filterOperator).toBe('OR');
    });

    it('sorts newest first, then by id, when the caller names no sort', () => {
        expect(enquiryListOptions({}).sort).toEqual({ createdAt: 'DESC', id: 'DESC' });
        expect(enquiryListOptions({ options: { sort: {} } }).sort).toEqual({ createdAt: 'DESC', id: 'DESC' });
    });

    it('does not mutate the caller options', () => {
        const options = Object.freeze({ take: 10 });
        expect(() => enquiryListOptions({ options })).not.toThrow();
    });
});

describe('enquiry list resolvers', () => {
    const ctx = {} as RequestContext;

    it('serviceEnquiries hands the merged options to the Channel-scoped service call', async () => {
        const service = { findEnquiriesForChannel: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }) };
        const resolver = new ServiceEnquiryAdminResolver(service as never);
        await resolver.serviceEnquiries(ctx, {
            take: 10,
            options: { sort: { buyerName: 'ASC' }, filter: { buyerName: { contains: 'Ra' } } } as never,
        });
        expect(service.findEnquiriesForChannel).toHaveBeenCalledWith(
            ctx,
            expect.objectContaining({
                skip: 0,
                take: 10,
                sort: { buyerName: 'ASC' },
                filter: { buyerName: { contains: 'Ra' } },
            }),
        );
    });

    it('disputedPostpaidEnquiries hands the merged options to the dispute list', async () => {
        const service = { listDisputedEnquiries: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }) };
        const resolver = new PostpaidDisputeAdminResolver(service as never);
        await resolver.disputedPostpaidEnquiries(ctx, { skip: 25, options: { take: 25, sort: { updatedAt: 'ASC' } } as never });
        expect(service.listDisputedEnquiries).toHaveBeenCalledWith(
            ctx,
            expect.objectContaining({ skip: 25, take: 25, sort: { updatedAt: 'ASC' } }),
        );
    });

    describe('access is unchanged', () => {
        const strategy = new DefaultEntityAccessControlStrategy();
        const contextHolding = (permissions: string[] | null) =>
            new RequestContext({
                apiType: 'admin',
                channel: new Channel({ id: 1, code: DEFAULT_CHANNEL_CODE }),
                authorizedAsOwnerOnly: false,
                isAuthorized: false,
                session: (permissions
                    ? {
                          user: {
                              id: 3,
                              identifier: 'someone@example.test',
                              verified: true,
                              channelPermissions: [
                                  { id: 1, token: 't', code: DEFAULT_CHANNEL_CODE, permissions },
                              ],
                          },
                      }
                    : undefined) as never,
            });
        const allowedFor = (handler: object, ctxToCheck: RequestContext) =>
            strategy.canAccess(ctxToCheck, Reflect.getMetadata(PERMISSIONS_METADATA_KEY, handler) as never);

        it('serviceEnquiries needs ReadSellerEnquiries', async () => {
            const handler = ServiceEnquiryAdminResolver.prototype.serviceEnquiries;
            expect(Reflect.getMetadata(PERMISSIONS_METADATA_KEY, handler)).toEqual([
                readSellerEnquiriesPermission.Permission,
            ]);
            await expect(allowedFor(handler, contextHolding([readSellerEnquiriesPermission.Permission]))).resolves.toBe(true);
            await expect(allowedFor(handler, contextHolding(['Authenticated']))).resolves.toBe(false);
            await expect(allowedFor(handler, contextHolding(null))).resolves.toBe(false);
        });

        it('disputedPostpaidEnquiries needs the dispute review permission', async () => {
            const handler = PostpaidDisputeAdminResolver.prototype.disputedPostpaidEnquiries;
            expect(Reflect.getMetadata(PERMISSIONS_METADATA_KEY, handler)).toEqual([
                reviewPostpaidCompletionDisputesPermission.Permission,
            ]);
            await expect(
                allowedFor(handler, contextHolding([reviewPostpaidCompletionDisputesPermission.Permission])),
            ).resolves.toBe(true);
            // Holding the seller's enquiry read permission is not enough for the portal dispute list.
            await expect(
                allowedFor(handler, contextHolding([readSellerEnquiriesPermission.Permission])),
            ).resolves.toBe(false);
            await expect(allowedFor(handler, contextHolding(null))).resolves.toBe(false);
        });
    });
});
