export const FULFILMENT_DISPATCH_PLUGIN_OPTIONS = Symbol('FULFILMENT_DISPATCH_PLUGIN_OPTIONS');
export const loggerCtx = 'FulfilmentDispatchPlugin';

/** Provider (and Fulfillment handler) code of the Saa9vi local-hub lane (ADR-017 section 2). */
export const LOCAL_HUB_PROVIDER = 'local-hub';

/** The only dispatch attempt that exists until redispatch is built. Every lookup and update names its attempt. */
export const CURRENT_DISPATCH_ATTEMPT = 1;
