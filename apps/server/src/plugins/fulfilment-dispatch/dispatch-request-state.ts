import { DispatchStatus } from './dispatch-status';

/**
 * Lifecycle of a `DispatchRequest` (ADR-017 section 8 item 8, DEC-106). This is the dispatch system's own record
 * of one dispatch attempt; `Fulfillment.customFields.dispatchStatus` is the seller-visible summary of it.
 *
 * - `QUEUED`: waiting to be sent (also between retries). A person may still cancel it.
 * - `SENDING`: a worker holds the claim and a provider call is (or may be) in flight. A person cannot cancel it.
 * - `ACCEPTED`: the provider durably accepted the request (DEC-106). Rider acceptance never changes this.
 * - `FAILED`: not accepted and will not be retried. An operator resolves it.
 * - `CANCELLED`: cancelled while still `QUEUED`; nothing was or will be sent.
 */
export const DISPATCH_REQUEST_STATES = ['QUEUED', 'SENDING', 'ACCEPTED', 'FAILED', 'CANCELLED'] as const;
export type DispatchRequestState = (typeof DISPATCH_REQUEST_STATES)[number];

/**
 * What the seller sees. `SENDING` is shown as `QUEUED`: from the seller's side the dispatch has not been accepted
 * yet. `CANCELLED` keeps the last status (`QUEUED`), as PR B's consistency table already allows.
 * `CANCEL_REQUESTED` has no request state of its own in C2a: it is recorded on the Fulfillment by PR D.
 */
export function dispatchStatusFor(state: DispatchRequestState): DispatchStatus {
    switch (state) {
        case 'QUEUED':
        case 'SENDING':
        case 'CANCELLED':
            return 'QUEUED';
        case 'ACCEPTED':
            return 'ACCEPTED';
        case 'FAILED':
            return 'FAILED';
    }
}
