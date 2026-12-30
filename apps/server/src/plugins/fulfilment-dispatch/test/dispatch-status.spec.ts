import { FulfillmentState } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { DISPATCH_STATUSES, isKnownDispatchStatus, isStatusConsistentWithState } from '../dispatch-status';

const STATES: FulfillmentState[] = ['Created', 'Pending', 'Shipped', 'Delivered', 'Cancelled'];

describe('DispatchStatus guard', () => {
    it('knows exactly the four ADR-017 statuses', () => {
        expect([...DISPATCH_STATUSES]).toEqual(['QUEUED', 'ACCEPTED', 'FAILED', 'CANCEL_REQUESTED']);
        for (const s of DISPATCH_STATUSES) expect(isKnownDispatchStatus(s)).toBe(true);
    });

    it('rejects null, undefined, other types and look-alike strings (null never means "not provider-managed")', () => {
        for (const v of [null, undefined, '', 'queued', ' QUEUED', 'DELIVERED', 'PENDING', 42, true, {}, ['QUEUED']]) {
            expect(isKnownDispatchStatus(v), String(JSON.stringify(v))).toBe(false);
        }
    });
});

describe('status and Fulfillment state consistency (the veto\'s model of a status it can explain)', () => {
    it('QUEUED only exists before the provider has accepted the delivery', () => {
        expect(isStatusConsistentWithState('QUEUED', 'Pending')).toBe(true);
        for (const s of ['Created', 'Shipped', 'Delivered'] as FulfillmentState[]) {
            expect(isStatusConsistentWithState('QUEUED', s), s).toBe(false);
        }
    });

    it('no status exists on a Created Fulfillment', () => {
        for (const status of DISPATCH_STATUSES) expect(isStatusConsistentWithState(status, 'Created')).toBe(false);
    });

    it('a Delivered Fulfillment can only have been ACCEPTED', () => {
        for (const status of DISPATCH_STATUSES) {
            expect(isStatusConsistentWithState(status, 'Delivered'), status).toBe(status === 'ACCEPTED');
        }
    });

    it('covers every status for every state without throwing', () => {
        for (const status of DISPATCH_STATUSES) for (const state of STATES) expect(typeof isStatusConsistentWithState(status, state)).toBe('boolean');
    });
});
