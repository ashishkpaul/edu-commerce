import { Channel, CurrencyCode, getConfigurationFunction, LanguageCode, RequestContext } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { LOCAL_HUB_CREATION_REFUSED, LOCAL_HUB_HANDLER_CODE, createLocalHubHandler } from '../local-hub-handler';
import { FulfilmentDispatchPlugin } from '../fulfilment-dispatch.plugin';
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

const handler = createLocalHubHandler();

describe('local-hub FulfillmentHandler (PR B)', () => {
    it('has the code `local-hub` and no arguments', () => {
        expect(handler.code).toBe(LOCAL_HUB_HANDLER_CODE);
        expect(LOCAL_HUB_HANDLER_CODE).toBe('local-hub');
        expect(handler.args).toEqual({});
    });

    it('refuses creation for every caller, including a context marked as the system worker', async () => {
        for (const ctx of [person, createSystemWorkerContext(channel)]) {
            await expect(Promise.resolve().then(() => handler.createFulfillment(ctx, [], [], []))).rejects.toThrow(LOCAL_HUB_CREATION_REFUSED);
        }
    });

    it('runs the veto on the persisted status through onFulfillmentTransition', async () => {
        const fulfillment = (status: unknown) => ({ customFields: { dispatchStatus: status } }) as never;
        const run = (from: string, to: string, ctx: RequestContext, status: unknown) =>
            Promise.resolve(handler.onFulfillmentTransition(from as never, to as never, { ctx, fulfillment: fulfillment(status), orders: [] } as never));
        expect(await run('Created', 'Pending', person, null)).toBe(true);
        expect(await run('Pending', 'Cancelled', person, 'QUEUED')).toBe(true);
        expect(await run('Pending', 'Cancelled', person, 'ACCEPTED')).toEqual(expect.stringMatching(/Request cancellation/));
        expect(await run('Pending', 'Shipped', person, null)).toEqual(expect.any(String));
        expect(await run('Pending', 'Shipped', createSystemWorkerContext(channel), null)).toBe(true);
    });

    it('each assembled configuration gets its own handler instance, so adjusting one cannot affect another', async () => {
        const configure = getConfigurationFunction(FulfilmentDispatchPlugin)!;
        const assemble = async () =>
            (await configure({ shippingOptions: { fulfillmentHandlers: [] }, customFields: { Fulfillment: [] } } as never)) as never as {
                shippingOptions: { fulfillmentHandlers: Array<{ code: string; createFulfillment: unknown }> };
            };
        const first = (await assemble()).shippingOptions.fulfillmentHandlers.find(h => h.code === LOCAL_HUB_HANDLER_CODE)!;
        const second = (await assemble()).shippingOptions.fulfillmentHandlers.find(h => h.code === LOCAL_HUB_HANDLER_CODE)!;
        expect(first).not.toBe(second);
        // Shadowing creation on one instance (what the e2e test lane does to its own application's handler) leaves the other refusing.
        first.createFulfillment = async () => ({ method: 'local-hub' });
        await expect(Promise.resolve().then(() => (second as never as typeof handler).createFulfillment(person, [], [], []))).rejects.toThrow(LOCAL_HUB_CREATION_REFUSED);
        await expect(Promise.resolve().then(() => createLocalHubHandler().createFulfillment(person, [], [], []))).rejects.toThrow(LOCAL_HUB_CREATION_REFUSED);
    });
});
