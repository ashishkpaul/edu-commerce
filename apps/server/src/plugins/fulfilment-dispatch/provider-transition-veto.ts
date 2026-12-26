import { FulfillmentState } from '@vendure/core';

import { isSystemWorkerContext } from './worker-context';

/** Dispatch statuses the veto needs. The full set belongs to the dispatch entity. */
export type VetoDispatchStatus = string | undefined;

export interface ProviderTransitionInput {
    from: FulfillmentState;
    to: FulfillmentState;
    /** The context of the transition (`data.ctx` in `onFulfillmentTransition`). */
    ctx: unknown;
    /** The dispatch status of the Fulfillment being transitioned, if known. */
    dispatchStatus?: VetoDispatchStatus;
}

/**
 * Veto rules for a provider-managed Fulfillment (ADR-017 section 4 item 4).
 * Returns `true` to allow, or the reason to veto (Vendure vetoes on `false` or a
 * string).
 *
 * 1. `Created -> Pending` is always allowed: Vendure runs it automatically in
 *    the seller's request when the Fulfillment is created.
 * 2. The system worker is allowed (it decides which transitions it performs).
 * 3. A person (seller or administrator) may only cancel a `Pending` Fulfillment,
 *    and only while the dispatch is still `QUEUED`. Everything else is refused,
 *    including `Shipped -> Cancelled` and `Delivered -> Cancelled`, which the
 *    default Vendure process allows.
 * 4. Anything that is neither of the above fails closed.
 */
export function evaluateProviderTransition(input: ProviderTransitionInput): true | string {
    const { from, to, ctx, dispatchStatus } = input;

    if (from === 'Created' && to === 'Pending') {
        return true;
    }
    if (isSystemWorkerContext(ctx)) {
        return true;
    }
    if (from === 'Pending' && to === 'Cancelled') {
        if (dispatchStatus === 'QUEUED') {
            return true;
        }
        if (dispatchStatus === 'ACCEPTED') {
            return 'This delivery has been accepted by the provider. Request cancellation instead of cancelling the Fulfillment.';
        }
        return 'This Fulfillment is managed by a delivery provider and cannot be cancelled in its current dispatch state.';
    }
    return `Fulfillment transition ${from} -> ${to} is managed by the delivery provider and cannot be made manually.`;
}
