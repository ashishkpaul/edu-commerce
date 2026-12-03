import { describe, expect, it } from 'vitest';

import { ServiceEnquiryStatus } from '../../catalogue/service-classification';
import { ServiceEnquiryStateMachine } from '../../enquiries/service-enquiry-state-machine';

describe('ServiceEnquiryStateMachine', () => {
    const stateMachine = new ServiceEnquiryStateMachine();

    it('permits valid Release 1.0 and 1.1 transitions', () => {
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.NEW,
                ServiceEnquiryStatus.ACKNOWLEDGED,
            ),
        ).not.toThrow();
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.CONTACTED,
                ServiceEnquiryStatus.COMPLETION_REPORTED,
            ),
        ).not.toThrow();
        // Buyer confirmation is persisted directly: COMPLETION_REPORTED -> REVIEW_ELIGIBLE.
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.COMPLETION_REPORTED,
                ServiceEnquiryStatus.REVIEW_ELIGIBLE,
            ),
        ).not.toThrow();
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.BUYER_DISPUTED,
                ServiceEnquiryStatus.UNDER_REVIEW,
            ),
        ).not.toThrow();
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.UNDER_REVIEW,
                ServiceEnquiryStatus.REVIEW_ELIGIBLE,
            ),
        ).not.toThrow();
    });

    it('rejects skipping buyer confirmation or reopening terminal states', () => {
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.NEW,
                ServiceEnquiryStatus.COMPLETION_REPORTED,
            ),
        ).toThrow();
        // BUYER_CONFIRMED is no longer a persisted intermediate state.
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.COMPLETION_REPORTED,
                ServiceEnquiryStatus.BUYER_CONFIRMED,
            ),
        ).toThrow();
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.CLOSED,
                ServiceEnquiryStatus.ACKNOWLEDGED,
            ),
        ).toThrow();
    });
});
