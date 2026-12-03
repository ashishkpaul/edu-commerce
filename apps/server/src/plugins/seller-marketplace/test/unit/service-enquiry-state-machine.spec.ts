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
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.COMPLETION_REPORTED,
                ServiceEnquiryStatus.BUYER_CONFIRMED,
            ),
        ).not.toThrow();
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.BUYER_CONFIRMED,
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
        expect(() =>
            stateMachine.assertTransition(
                ServiceEnquiryStatus.COMPLETION_REPORTED,
                ServiceEnquiryStatus.REVIEW_ELIGIBLE,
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
