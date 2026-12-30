import { Channel, CurrencyCode, LanguageCode, RequestContext } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { LOCAL_HUB_CREATION_REFUSED, LOCAL_HUB_HANDLER_CODE, localHubHandler } from '../local-hub-handler';
import { createSystemWorkerContext } from '../worker-context';

const channel = new Channel({
    id: 7,
    code: 'seller-a',
    token: 't',
    defaultLanguageCode: LanguageCode.en,
    defaultCurrencyCode: CurrencyCode.INR,
    pricesIncludeTax: false,
} as Partial<Channel>);
const person = new RequestContext({
    apiType: 'admin',
    channel,
    isAuthorized: true,
    authorizedAsOwnerOnly: false,
    session: { id: 's', token: 'x', expires: new Date(Date.now() + 60_000), cacheExpiry: 60, activeChannelId: 7, user: { id: 11, identifier: 'o', verified: true, channelPermissions: [] } } as never,
});

describe('local-hub FulfillmentHandler (PR B)', () => {
    it('has the code `local-hub` and no arguments', () => {
        expect(localHubHandler.code).toBe(LOCAL_HUB_HANDLER_CODE);
        expect(LOCAL_HUB_HANDLER_CODE).toBe('local-hub');
        expect(localHubHandler.args).toEqual({});
    });

    it('refuses creation for every caller, including a context marked as the system worker', async () => {
        for (const ctx of [person, createSystemWorkerContext(channel)]) {
            await expect(Promise.resolve().then(() => localHubHandler.createFulfillment(ctx, [], [], []))).rejects.toThrow(LOCAL_HUB_CREATION_REFUSED);
        }
    });

    it('runs the veto on the persisted status through onFulfillmentTransition', async () => {
        const fulfillment = (status: unknown) => ({ customFields: { dispatchStatus: status } }) as never;
        const run = (from: string, to: string, ctx: RequestContext, status: unknown) =>
            Promise.resolve(localHubHandler.onFulfillmentTransition(from as never, to as never, { ctx, fulfillment: fulfillment(status), orders: [] } as never));
        expect(await run('Created', 'Pending', person, null)).toBe(true);
        expect(await run('Pending', 'Cancelled', person, 'QUEUED')).toBe(true);
        expect(await run('Pending', 'Cancelled', person, 'ACCEPTED')).toEqual(expect.stringMatching(/Request cancellation/));
        expect(await run('Pending', 'Shipped', person, null)).toEqual(expect.any(String));
        expect(await run('Pending', 'Shipped', createSystemWorkerContext(channel), null)).toBe(true);
    });
});
