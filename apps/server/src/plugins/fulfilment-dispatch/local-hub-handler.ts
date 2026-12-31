import { FulfillmentHandler, LanguageCode } from '@vendure/core';

import { LOCAL_HUB_PROVIDER } from './constants';
import { DispatchEligibilityService } from './dispatch-eligibility.service';
import { DispatchRequestService } from './dispatch-request.service';
import { ELIGIBILITY_MESSAGES } from './eligibility/eligibility';
import { evaluateProviderTransition } from './provider-transition-veto';
import { isSystemWorkerContext } from './worker-context';

export const LOCAL_HUB_HANDLER_CODE = LOCAL_HUB_PROVIDER;

/**
 * Shown to a person who tries to create a `local-hub` Fulfillment while dispatch is switched off, and to anyone if
 * the handler is somehow not initialised. Kept as the PR B text: with the global switch off (the default, and the
 * only value `vendure-config.ts` sets) creation is refused exactly as before.
 */
export const LOCAL_HUB_CREATION_REFUSED = ELIGIBILITY_MESSAGES.DISPATCH_DISABLED;

/**
 * Builds the `local-hub` Fulfillment handler (ADR-017, ADR-020).
 *
 * **Creation (PR C2a)** runs the eligibility guard: global switch, seller Channel, enabled zone, enrolment, pickup
 * point, pincode allowlist, drop coordinate, distance cap, valid payload. Any failure throws a plain message for the
 * seller and creates nothing. Success saves the Fulfillment with `dispatchStatus = QUEUED`.
 *
 * **`Created -> Pending`** creates the `DispatchRequest` row in the same transaction (a thrown error rolls the whole
 * Fulfillment creation back). **`Pending -> Cancelled` by a person** cancels the request with a conditional update
 * that cannot succeed if a worker has already claimed it. Both go through the services found in `init`. Neither calls
 * a provider, queues a job or reads the environment.
 *
 * A factory, not a module-level singleton: `FulfilmentDispatchPlugin` builds a fresh instance each time a
 * configuration is assembled, so two applications in one process never share a handler or its services.
 */
export function createLocalHubHandler(): FulfillmentHandler {
    let eligibility: DispatchEligibilityService | undefined;
    let requests: DispatchRequestService | undefined;

    return new FulfillmentHandler({
        code: LOCAL_HUB_HANDLER_CODE,
        description: [
            {
                languageCode: LanguageCode.en,
                value: 'Local hub delivery (Saa9vi dispatch). Available only to enrolled sellers inside an enabled delivery zone.',
            },
        ],
        args: {},
        init: injector => {
            eligibility = injector.get(DispatchEligibilityService);
            requests = injector.get(DispatchRequestService);
        },
        createFulfillment: async (ctx, orders, lines) => {
            if (!eligibility) {
                throw new Error(LOCAL_HUB_CREATION_REFUSED);
            }
            const itemCount = lines.reduce((n, l) => n + l.quantity, 0);
            const result = await eligibility.evaluate(ctx, orders, itemCount);
            if (!result.ok) {
                throw new Error(ELIGIBILITY_MESSAGES[result.reason]);
            }
            return {
                method: LOCAL_HUB_HANDLER_CODE,
                trackingCode: '',
                customFields: { dispatchStatus: 'QUEUED' },
            };
        },
        onFulfillmentTransition: async (fromState, toState, { ctx, fulfillment, orders }) => {
            const verdict = evaluateProviderTransition({
                from: fromState,
                to: toState,
                ctx,
                dispatchStatus: fulfillment.customFields?.dispatchStatus,
            });
            if (verdict !== true) {
                return verdict;
            }
            if (fromState === 'Created' && toState === 'Pending') {
                if (!requests) {
                    throw new Error(LOCAL_HUB_CREATION_REFUSED);
                }
                await requests.createForFulfillment(ctx, fulfillment, orders);
                return true;
            }
            if (fromState === 'Pending' && toState === 'Cancelled' && !isSystemWorkerContext(ctx)) {
                if (!requests) {
                    return 'This delivery cannot be cancelled manually right now.';
                }
                return requests.cancelQueuedForPerson(ctx, fulfillment.id);
            }
            return true;
        },
    });
}
