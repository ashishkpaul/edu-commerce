import { FulfillmentState } from '@vendure/core';

import { isKnownDispatchStatus, isStatusConsistentWithState } from './dispatch-status';
import { isSystemWorkerContext } from './worker-context';

export interface ProviderTransitionInput {
    from: FulfillmentState;
    to: FulfillmentState;
    /** The context of the transition (`data.ctx` in `onFulfillmentTransition`). */
    ctx: unknown;
    /**
     * The persisted dispatch status of the Fulfillment being transitioned, exactly as stored. It is `unknown` on
     * purpose: null, a missing value and a value outside `DispatchStatus` all fail closed for people.
     */
    dispatchStatus?: unknown;
}

const MANAGED = 'This Fulfillment is managed by a delivery provider';

/**
 * Veto rules for a provider-managed (`local-hub`) Fulfillment (ADR-017 section 4 item 4). Returns `true` to
 * allow, or the reason to veto (Vendure vetoes on `false` or a string). Applies to people, administrators
 * included: an administrator context is not a bypass.
 *
 * 1. `Created -> Pending` is always allowed: Vendure runs it automatically in the seller's request when the
 *    Fulfillment is created, before any dispatch status exists.
 * 2. The system worker is allowed (it decides which transitions it performs).
 * 3. For everyone else the persisted status must be a known `DispatchStatus` that can exist in the current
 *    Fulfillment state. Null, unknown and inconsistent values are refused.
 * 4. A person may only cancel a `Pending` Fulfillment, and only while the dispatch is `QUEUED`. Everything else
 *    is refused, including `Shipped -> Cancelled` and `Delivered -> Cancelled`, which the default Vendure
 *    process allows.
 */
export function evaluateProviderTransition(input: ProviderTransitionInput): true | string {
    const { from, to, ctx, dispatchStatus } = input;

    if (from === 'Created' && to === 'Pending') {
        return true;
    }
    if (isSystemWorkerContext(ctx)) {
        return true;
    }
    if (!isKnownDispatchStatus(dispatchStatus)) {
        return `${MANAGED} and its dispatch state is unknown, so it cannot be changed manually.`;
    }
    if (!isStatusConsistentWithState(dispatchStatus, from)) {
        return `${MANAGED} and its dispatch state does not match the Fulfillment state, so it cannot be changed manually.`;
    }
    if (from === 'Pending' && to === 'Cancelled') {
        switch (dispatchStatus) {
            case 'QUEUED':
                return true;
            case 'ACCEPTED':
                return 'This delivery has been accepted by the provider. Request cancellation instead of cancelling the Fulfillment.';
            case 'CANCEL_REQUESTED':
                return 'Cancellation has been requested and is waiting for the provider to respond. It cannot be cancelled manually.';
            case 'FAILED':
                return 'This delivery failed and is resolved by an operator. It cannot be cancelled manually.';
        }
    }
    return `Fulfillment transition ${from} -> ${to} is managed by the delivery provider and cannot be made manually.`;
}
