import { Channel, CurrencyCode, FulfillmentState, LanguageCode, RequestContext } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { evaluateProviderTransition } from '../provider-transition-veto';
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
    session: {
        id: 's',
        token: 'x',
        expires: new Date(Date.now() + 60_000),
        cacheExpiry: 60,
        activeChannelId: 7,
        user: { id: 11, identifier: 'owner', verified: true, channelPermissions: [] },
    } as never,
});
const worker = createSystemWorkerContext(channel);
const internalNoUser = new RequestContext({
    apiType: 'admin',
    channel,
    isAuthorized: true,
    authorizedAsOwnerOnly: false,
});

const STATES: FulfillmentState[] = ['Created', 'Pending', 'Shipped', 'Delivered', 'Cancelled'];
const isVetoed = (r: true | string) => typeof r === 'string';

describe('evaluateProviderTransition', () => {
    it('always allows Created -> Pending, for a person and for the worker', () => {
        for (const ctx of [person, worker, internalNoUser]) {
            expect(evaluateProviderTransition({ from: 'Created', to: 'Pending', ctx })).toBe(true);
        }
    });

    it('lets a person cancel a Pending Fulfillment only while the dispatch is QUEUED', () => {
        const base = { from: 'Pending', to: 'Cancelled', ctx: person } as const;
        expect(evaluateProviderTransition({ ...base, dispatchStatus: 'QUEUED' })).toBe(true);
        expect(isVetoed(evaluateProviderTransition({ ...base, dispatchStatus: 'ACCEPTED' }))).toBe(true);
        expect(isVetoed(evaluateProviderTransition({ ...base, dispatchStatus: 'CANCEL_REQUESTED' }))).toBe(true);
        expect(isVetoed(evaluateProviderTransition({ ...base, dispatchStatus: undefined }))).toBe(true);
        expect(evaluateProviderTransition({ ...base, dispatchStatus: 'ACCEPTED' })).toMatch(/Request cancellation/);
    });

    it('vetoes every other person transition, including the ones Vendure allows by default', () => {
        const defaultlyLegal: Array<[FulfillmentState, FulfillmentState]> = [
            ['Pending', 'Shipped'],
            ['Pending', 'Delivered'],
            ['Shipped', 'Delivered'],
            ['Shipped', 'Cancelled'],
            ['Delivered', 'Cancelled'],
        ];
        for (const [from, to] of defaultlyLegal) {
            for (const dispatchStatus of ['QUEUED', 'ACCEPTED', undefined]) {
                expect(
                    isVetoed(evaluateProviderTransition({ from, to, ctx: person, dispatchStatus })),
                    `${from} -> ${to} (${String(dispatchStatus)})`,
                ).toBe(true);
            }
        }
    });

    it('fails closed for a context with no user that is not the worker', () => {
        for (const [from, to] of [
            ['Pending', 'Shipped'],
            ['Shipped', 'Delivered'],
            ['Shipped', 'Cancelled'],
        ] as Array<[FulfillmentState, FulfillmentState]>) {
            expect(isVetoed(evaluateProviderTransition({ from, to, ctx: internalNoUser }))).toBe(true);
        }
        expect(isVetoed(evaluateProviderTransition({ from: 'Pending', to: 'Shipped', ctx: undefined }))).toBe(true);
    });

    it('allows the worker, including after a copy (withTransaction)', () => {
        for (const from of STATES) {
            for (const to of STATES) {
                expect(evaluateProviderTransition({ from, to, ctx: worker })).toBe(true);
                expect(evaluateProviderTransition({ from, to, ctx: worker.copy() })).toBe(true);
            }
        }
    });

    it('refuses a worker context rebuilt from job data', () => {
        const rebuilt = RequestContext.deserialize(worker.serialize());
        expect(isVetoed(evaluateProviderTransition({ from: 'Pending', to: 'Shipped', ctx: rebuilt }))).toBe(true);
    });

    it('fails closed for a null, missing, unknown or look-alike status, for every person transition except Created -> Pending', () => {
        for (const dispatchStatus of [null, undefined, '', 'queued', 'DELIVERED', 42, {}]) {
            for (const from of STATES) {
                for (const to of STATES) {
                    const r = evaluateProviderTransition({ from, to, ctx: person, dispatchStatus });
                    if (from === 'Created' && to === 'Pending') expect(r).toBe(true);
                    else expect(isVetoed(r), `${from} -> ${to} (${JSON.stringify(dispatchStatus)})`).toBe(true);
                }
            }
        }
        expect(evaluateProviderTransition({ from: 'Pending', to: 'Cancelled', ctx: person, dispatchStatus: null })).toMatch(/unknown/);
    });

    it('refuses a known status that cannot exist in the current Fulfillment state (inconsistent)', () => {
        const r = evaluateProviderTransition({ from: 'Shipped', to: 'Cancelled', ctx: person, dispatchStatus: 'QUEUED' });
        expect(r).toMatch(/does not match the Fulfillment state/);
        expect(isVetoed(evaluateProviderTransition({ from: 'Delivered', to: 'Cancelled', ctx: person, dispatchStatus: 'QUEUED' }))).toBe(true);
        expect(isVetoed(evaluateProviderTransition({ from: 'Shipped', to: 'Delivered', ctx: person, dispatchStatus: 'QUEUED' }))).toBe(true);
    });

    it('gives each non-QUEUED Pending -> Cancelled refusal its own reason', () => {
        const base = { from: 'Pending', to: 'Cancelled', ctx: person } as const;
        expect(evaluateProviderTransition({ ...base, dispatchStatus: 'ACCEPTED' })).toMatch(/Request cancellation/);
        expect(evaluateProviderTransition({ ...base, dispatchStatus: 'CANCEL_REQUESTED' })).toMatch(/waiting for the provider/);
        expect(evaluateProviderTransition({ ...base, dispatchStatus: 'FAILED' })).toMatch(/resolved by an operator/);
    });

    it('treats an administrator the same as a seller: an administrator context is not a bypass', () => {
        const admin = new RequestContext({
            apiType: 'admin',
            channel,
            isAuthorized: true,
            authorizedAsOwnerOnly: false,
            session: {
                id: 'a',
                token: 'y',
                expires: new Date(Date.now() + 60_000),
                cacheExpiry: 60,
                activeChannelId: 7,
                user: { id: 1, identifier: 'superadmin', verified: true, channelPermissions: [] },
            } as never,
        });
        for (const status of ['QUEUED', 'ACCEPTED', 'CANCEL_REQUESTED', 'FAILED', null]) {
            for (const [from, to] of [['Pending', 'Cancelled'], ['Pending', 'Shipped'], ['Shipped', 'Delivered']] as Array<[FulfillmentState, FulfillmentState]>) {
                expect(evaluateProviderTransition({ from, to, ctx: admin, dispatchStatus: status })).toEqual(
                    evaluateProviderTransition({ from, to, ctx: person, dispatchStatus: status }),
                );
            }
        }
    });

    it('allows the worker whatever the stored status is', () => {
        for (const dispatchStatus of [null, undefined, 'FAILED', 'nonsense']) {
            expect(evaluateProviderTransition({ from: 'Pending', to: 'Cancelled', ctx: worker, dispatchStatus })).toBe(true);
        }
    });
});
