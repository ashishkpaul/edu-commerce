import { Channel, CurrencyCode, getConfigurationFunction, Injector, LanguageCode, RequestContext } from '@vendure/core';
import { describe, expect, it, vi } from 'vitest';

import { DispatchEligibilityService } from '../dispatch-eligibility.service';
import { CANCEL_WHILE_SENDING_REFUSED, DispatchRequestService } from '../dispatch-request.service';
import { ELIGIBILITY_MESSAGES } from '../eligibility/eligibility';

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

/** A handler wired to stub services, so the handler's own logic is tested without a database. */
function wiredHandler(over: { evaluate?: (...a: unknown[]) => unknown; create?: () => unknown; cancel?: () => unknown } = {}) {
    const evaluate = vi.fn(over.evaluate ?? (async () => ({ ok: true })));
    const create = vi.fn(over.create ?? (async () => ({})));
    const cancel = vi.fn(over.cancel ?? (async () => true));
    const h = createLocalHubHandler();
    const services = new Map<unknown, unknown>([
        [DispatchEligibilityService, { evaluate }],
        [DispatchRequestService, { createForFulfillment: create, cancelQueuedForPerson: cancel }],
    ]);
    void h.init({ get: (t: unknown) => services.get(t) } as unknown as Injector);
    return { h, evaluate, create, cancel };
}

describe('local-hub FulfillmentHandler (PR B)', () => {
    it('has the code `local-hub` and no arguments', () => {
        expect(handler.code).toBe(LOCAL_HUB_HANDLER_CODE);
        expect(LOCAL_HUB_HANDLER_CODE).toBe('local-hub');
        expect(handler.args).toEqual({});
    });

    it('an uninitialised handler refuses creation for every caller, including a system worker context (fails closed)', async () => {
        for (const ctx of [person, createSystemWorkerContext(channel)]) {
            await expect(Promise.resolve().then(() => handler.createFulfillment(ctx, [], [], []))).rejects.toThrow(LOCAL_HUB_CREATION_REFUSED);
        }
    });

    it('creation runs the eligibility guard with the total quantity, and creates a QUEUED Fulfillment only when it passes', async () => {
        const { h, evaluate } = wiredHandler();
        const lines = [{ orderLineId: 1, quantity: 2 }, { orderLineId: 2, quantity: 3 }];
        const result = await h.createFulfillment(person, [{ id: 1 } as never], lines as never, []);
        expect(evaluate).toHaveBeenCalledWith(person, [{ id: 1 }], 5);
        expect(result).toEqual({ method: 'local-hub', trackingCode: '', customFields: { dispatchStatus: 'QUEUED' } });
    });

    it('a refused guard throws the seller-facing message for its reason and creates nothing', async () => {
        for (const reason of Object.keys(ELIGIBILITY_MESSAGES) as Array<keyof typeof ELIGIBILITY_MESSAGES>) {
            const { h } = wiredHandler({ evaluate: async () => ({ ok: false, reason }) });
            await expect(Promise.resolve().then(() => h.createFulfillment(person, [], [], []))).rejects.toThrow(ELIGIBILITY_MESSAGES[reason]);
        }
    });

    it('runs the veto on the persisted status through onFulfillmentTransition', async () => {
        const { h } = wiredHandler();
        const fulfillment = (status: unknown) => ({ id: 5, customFields: { dispatchStatus: status } }) as never;
        const run = (from: string, to: string, ctx: RequestContext, status: unknown) =>
            Promise.resolve(h.onFulfillmentTransition(from as never, to as never, { ctx, fulfillment: fulfillment(status), orders: [] } as never));
        expect(await run('Created', 'Pending', person, null)).toBe(true);
        expect(await run('Pending', 'Cancelled', person, 'QUEUED')).toBe(true);
        expect(await run('Pending', 'Cancelled', person, 'ACCEPTED')).toEqual(expect.stringMatching(/Request cancellation/));
        expect(await run('Pending', 'Shipped', person, null)).toEqual(expect.any(String));
        expect(await run('Pending', 'Shipped', createSystemWorkerContext(channel), null)).toBe(true);
    });

    it('Created to Pending creates the request row, and a failure there is thrown so the whole creation rolls back', async () => {
        const { h, create } = wiredHandler();
        const data = { ctx: person, fulfillment: { id: 5, customFields: {} }, orders: [{ id: 1 }] } as never;
        expect(await h.onFulfillmentTransition('Created', 'Pending', data)).toBe(true);
        expect(create).toHaveBeenCalledTimes(1);
        const failing = wiredHandler({ create: async () => { throw new Error('refused'); } });
        await expect(Promise.resolve().then(() => failing.h.onFulfillmentTransition('Created', 'Pending', data))).rejects.toThrow('refused');
        // An uninitialised handler never lets a Created -> Pending through without a request row.
        await expect(Promise.resolve().then(() => handler.onFulfillmentTransition('Created', 'Pending', data))).rejects.toThrow(LOCAL_HUB_CREATION_REFUSED);
    });

    it('a person cancelling a QUEUED Fulfillment goes through the conditional update, and its refusal is the veto reason', async () => {
        const allowed = wiredHandler();
        const data = (ctx: RequestContext) => ({ ctx, fulfillment: { id: 5, customFields: { dispatchStatus: 'QUEUED' } }, orders: [] }) as never;
        expect(await allowed.h.onFulfillmentTransition('Pending', 'Cancelled', data(person))).toBe(true);
        expect(allowed.cancel).toHaveBeenCalledWith(person, 5);
        const sending = wiredHandler({ cancel: async () => CANCEL_WHILE_SENDING_REFUSED });
        expect(await sending.h.onFulfillmentTransition('Pending', 'Cancelled', data(person))).toBe(CANCEL_WHILE_SENDING_REFUSED);
    });

    it('the system worker cancelling does not use the person-cancel path', async () => {
        const { h, cancel } = wiredHandler();
        const data = { ctx: createSystemWorkerContext(channel), fulfillment: { id: 5, customFields: { dispatchStatus: 'FAILED' } }, orders: [] } as never;
        expect(await h.onFulfillmentTransition('Pending', 'Cancelled', data)).toBe(true);
        expect(cancel).not.toHaveBeenCalled();
    });

    it('an uninitialised handler refuses a person\'s cancel of a QUEUED Fulfillment', async () => {
        const data = { ctx: person, fulfillment: { id: 5, customFields: { dispatchStatus: 'QUEUED' } }, orders: [] } as never;
        expect(await handler.onFulfillmentTransition('Pending', 'Cancelled', data)).toEqual(expect.stringMatching(/cannot be cancelled manually/));
    });

    it('each assembled configuration gets its own handler instance, so adjusting one cannot affect another', async () => {
        const configure = getConfigurationFunction(FulfilmentDispatchPlugin)!;
        const assemble = async () =>
            (await configure({ shippingOptions: { fulfillmentHandlers: [] }, customFields: { Fulfillment: [] }, authOptions: {} } as never)) as never as {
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
