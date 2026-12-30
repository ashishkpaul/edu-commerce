import { FulfillmentState } from '@vendure/core';

/**
 * Persisted dispatch status of a provider-managed Fulfillment (ADR-017 sections 2, 4 and 8 item 8; ADR-020
 * section 1). One exported union plus a runtime guard, so the transition veto never works on a free string.
 *
 * The persisted field is nullable, but **null never means "not provider-managed"**. Whether a Fulfillment is
 * provider-managed is decided by its handler code (`local-hub`); a `local-hub` Fulfillment with a null or
 * unknown status is an error state, and the veto treats it as one.
 */
export const DISPATCH_STATUSES = ['QUEUED', 'ACCEPTED', 'FAILED', 'CANCEL_REQUESTED'] as const;
export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

export function isKnownDispatchStatus(value: unknown): value is DispatchStatus {
    return typeof value === 'string' && (DISPATCH_STATUSES as readonly string[]).includes(value);
}

/**
 * Which Fulfillment states a status can exist in. This is the veto's model of "a status it can explain": the
 * veto refuses to rely on a status that cannot occur for the Fulfillment's current state (for example `QUEUED`
 * on a `Shipped` Fulfillment). Provisional: PR C and PR D, which create these statuses, may widen it, and
 * each change is reviewed with them. `Created` has no status yet and `Cancelled` keeps its last one.
 */
const STATES_BY_STATUS: Record<DispatchStatus, readonly FulfillmentState[]> = {
    QUEUED: ['Pending', 'Cancelled'],
    ACCEPTED: ['Pending', 'Shipped', 'Delivered', 'Cancelled'],
    CANCEL_REQUESTED: ['Pending', 'Shipped', 'Cancelled'],
    FAILED: ['Pending', 'Shipped', 'Cancelled'],
};

export function isStatusConsistentWithState(status: DispatchStatus, state: FulfillmentState): boolean {
    return STATES_BY_STATUS[status].includes(state);
}
