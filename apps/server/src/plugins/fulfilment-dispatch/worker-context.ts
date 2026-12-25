import { Channel, LanguageCode, RequestContext } from '@vendure/core';

/**
 * System-worker marker for provider-managed Fulfillments (ADR-017 section 4
 * item 4, amendment draft section 4).
 *
 * Vendure runs the same Fulfillment state machine for people and for our
 * dispatch worker, so the transition veto needs a positive way to recognise the
 * worker. The absence of a user is not one: other internal code paths and
 * deserialised job contexts (which keep the session) look similar.
 *
 * Design, from reading Vendure 3.9.0:
 * - `RequestContext.copy()` is `Object.assign(Object.create(proto), this, ...)`,
 *   and `withTransaction` works on such a copy. A registry of context objects
 *   would lose the marker there. An own enumerable property keyed by a
 *   module-private Symbol survives the copy.
 * - `serialize()` writes a fixed list of fields, so the marker does not reach
 *   job data, and `deserialize()` builds a new context without it. A worker
 *   builds its context again in each job and never reuses a serialised one.
 * - The Symbol and the token are not exported, so request input, job data and
 *   other plugins cannot produce a context that passes the check.
 */
const WORKER_MARKER = Symbol('fulfilment-dispatch.system-worker');
const WORKER_TOKEN: object = Object.freeze({});

interface MarkedContext {
    [WORKER_MARKER]?: object;
}

export interface SystemWorkerContextOptions {
    languageCode?: LanguageCode;
}

/**
 * The only way to create a system-worker context. Call it from the dispatch
 * worker and from the audited Super Admin override service, and nowhere else.
 * Never pass it a context taken from a request or from job data.
 */
export function createSystemWorkerContext(
    channel: Channel,
    options: SystemWorkerContextOptions = {},
): RequestContext {
    const ctx = new RequestContext({
        apiType: 'admin',
        channel,
        languageCode: options.languageCode ?? channel.defaultLanguageCode,
        isAuthorized: true,
        authorizedAsOwnerOnly: false,
    });
    (ctx as unknown as MarkedContext)[WORKER_MARKER] = WORKER_TOKEN;
    return ctx;
}

/** True only for a context made by `createSystemWorkerContext` or a copy of one. */
export function isSystemWorkerContext(ctx: unknown): boolean {
    return (
        ctx instanceof RequestContext &&
        (ctx as unknown as MarkedContext)[WORKER_MARKER] === WORKER_TOKEN
    );
}
