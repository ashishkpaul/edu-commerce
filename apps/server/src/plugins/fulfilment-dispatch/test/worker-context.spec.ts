import { Channel, CurrencyCode, LanguageCode, RequestContext } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { createSystemWorkerContext, isSystemWorkerContext } from '../worker-context';

function channel(): Channel {
    return new Channel({
        id: 7,
        code: 'seller-a',
        token: 'seller-a-token',
        defaultLanguageCode: LanguageCode.en,
        defaultCurrencyCode: CurrencyCode.INR,
        pricesIncludeTax: false,
    } as Partial<Channel>);
}

function personContext(role: 'seller' | 'admin'): RequestContext {
    return new RequestContext({
        apiType: 'admin',
        channel: channel(),
        isAuthorized: true,
        authorizedAsOwnerOnly: false,
        session: {
            id: 's',
            token: 'secret-token',
            expires: new Date(Date.now() + 60_000),
            cacheExpiry: 60,
            activeChannelId: 7,
            user: {
                id: role === 'seller' ? 11 : 1,
                identifier: role,
                verified: true,
                channelPermissions: [],
            },
        } as never,
    });
}

describe('system-worker context marker', () => {
    it('recognises a context made by the factory', () => {
        expect(isSystemWorkerContext(createSystemWorkerContext(channel()))).toBe(true);
    });

    it('keeps the marker on a copy (withTransaction works on a copy)', () => {
        const worker = createSystemWorkerContext(channel());
        const copy = worker.copy();
        expect(copy).not.toBe(worker);
        expect(isSystemWorkerContext(copy)).toBe(true);
        expect(isSystemWorkerContext(copy.copy(channel()))).toBe(true);
    });

    it('does not carry the marker through serialize and deserialize (jobs)', () => {
        const worker = createSystemWorkerContext(channel());
        const rebuilt = RequestContext.deserialize(worker.serialize());
        expect(isSystemWorkerContext(rebuilt)).toBe(false);
        expect(JSON.stringify(worker.serialize())).not.toContain('system-worker');
    });

    it('is not set on seller or administrator contexts, or on their copies', () => {
        for (const role of ['seller', 'admin'] as const) {
            const ctx = personContext(role);
            expect(isSystemWorkerContext(ctx)).toBe(false);
            expect(isSystemWorkerContext(ctx.copy())).toBe(false);
            expect(isSystemWorkerContext(RequestContext.deserialize(ctx.serialize()))).toBe(false);
        }
    });

    it('is not set on an ordinary internal context without a user', () => {
        const internal = new RequestContext({
            apiType: 'admin',
            channel: channel(),
            isAuthorized: true,
            authorizedAsOwnerOnly: false,
        });
        expect(internal.activeUserId).toBeUndefined();
        expect(isSystemWorkerContext(internal)).toBe(false);
    });

    it('cannot be forged with look-alike properties or objects', () => {
        const ctx = personContext('seller') as unknown as Record<string | symbol, unknown>;
        ctx['fulfilment-dispatch.system-worker'] = true;
        ctx[Symbol.for('fulfilment-dispatch.system-worker')] = true;
        ctx[Symbol('fulfilment-dispatch.system-worker')] = {};
        expect(isSystemWorkerContext(ctx)).toBe(false);
        expect(isSystemWorkerContext(ctx.constructor === RequestContext ? ctx : null)).toBe(false);

        const worker = createSystemWorkerContext(channel());
        // A plain object carrying copies of every own property is not a RequestContext.
        expect(isSystemWorkerContext({ ...worker })).toBe(false);
        expect(isSystemWorkerContext(Object.assign({}, worker))).toBe(false);
        expect(isSystemWorkerContext(undefined)).toBe(false);
        expect(isSystemWorkerContext(null)).toBe(false);
        expect(isSystemWorkerContext('worker')).toBe(false);
    });

    it('gives the worker an admin API context with no active user', () => {
        const worker = createSystemWorkerContext(channel());
        expect(worker.apiType).toBe('admin');
        expect(worker.activeUserId).toBeUndefined();
        expect(worker.channelId).toBe(7);
    });
});
