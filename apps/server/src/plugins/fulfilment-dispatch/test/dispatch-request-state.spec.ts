import { describe, expect, it } from 'vitest';

import { dispatchStatusFor, DISPATCH_REQUEST_STATES } from '../dispatch-request-state';
import { isKnownDispatchStatus, isStatusConsistentWithState } from '../dispatch-status';

describe('request state to seller-visible dispatchStatus (DEC-106)', () => {
    it('maps every request state to a known status', () => {
        for (const state of DISPATCH_REQUEST_STATES) expect(isKnownDispatchStatus(dispatchStatusFor(state)), state).toBe(true);
    });

    it('QUEUED and SENDING both show QUEUED: from the seller\'s side nothing has been accepted yet', () => {
        expect(dispatchStatusFor('QUEUED')).toBe('QUEUED');
        expect(dispatchStatusFor('SENDING')).toBe('QUEUED');
    });

    it('only a verified provider acceptance shows ACCEPTED, and a failure shows FAILED', () => {
        expect(dispatchStatusFor('ACCEPTED')).toBe('ACCEPTED');
        expect(dispatchStatusFor('FAILED')).toBe('FAILED');
    });

    it('CANCELLED keeps the last status (QUEUED), which PR B\'s consistency table allows on a Cancelled Fulfillment', () => {
        expect(dispatchStatusFor('CANCELLED')).toBe('QUEUED');
        expect(isStatusConsistentWithState('QUEUED', 'Cancelled')).toBe(true);
    });

    it('each status is consistent with a Pending Fulfillment, where every request starts', () => {
        for (const state of DISPATCH_REQUEST_STATES.filter(s => s !== 'CANCELLED')) {
            expect(isStatusConsistentWithState(dispatchStatusFor(state), 'Pending'), state).toBe(true);
        }
    });
});
