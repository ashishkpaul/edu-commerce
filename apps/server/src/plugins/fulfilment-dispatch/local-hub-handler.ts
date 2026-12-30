import { FulfillmentHandler, LanguageCode } from '@vendure/core';

import { evaluateProviderTransition } from './provider-transition-veto';

export const LOCAL_HUB_HANDLER_CODE = 'local-hub';

/**
 * Shown to a person who tries to create a `local-hub` Fulfillment. PR B refuses **unconditionally**: nothing
 * can enable a dispatch zone yet, and an enabled zone row inserted by hand must not make the handler usable.
 * The zone check arrives with the dispatch worker in PR C (DEC-101 Amendment 1).
 */
export const LOCAL_HUB_CREATION_REFUSED =
    'Local hub delivery is not available yet. Choose another fulfilment method.';

/**
 * Builds the `local-hub` Fulfillment handler (ADR-017, ADR-020). Registered so the transition veto runs through a
 * real handler on Vendure's real Fulfillment process; **creation is refused** until the dispatch path exists (PR C).
 * It reads the persisted `dispatchStatus`; it has no job, provider call or event.
 *
 * A factory, not a module-level singleton: `FulfilmentDispatchPlugin` builds a fresh instance each time a
 * configuration is assembled, so two applications in one process never share a handler instance and nothing that
 * adjusts one application's handler (the e2e test lane does) can leak into another.
 */
export function createLocalHubHandler(): FulfillmentHandler {
    return new FulfillmentHandler({
        code: LOCAL_HUB_HANDLER_CODE,
        description: [
            {
                languageCode: LanguageCode.en,
                value: 'Local hub delivery (Saa9vi dispatch). Not available yet: creation is refused.',
            },
        ],
        args: {},
        createFulfillment: () => {
            throw new Error(LOCAL_HUB_CREATION_REFUSED);
        },
        onFulfillmentTransition: (fromState, toState, { ctx, fulfillment }) =>
            evaluateProviderTransition({
                from: fromState,
                to: toState,
                ctx,
                dispatchStatus: fulfillment.customFields?.dispatchStatus,
            }),
    });
}
