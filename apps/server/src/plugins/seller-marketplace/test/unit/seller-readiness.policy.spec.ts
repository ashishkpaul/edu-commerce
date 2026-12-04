import { Seller } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { SellerStatus } from '../../catalogue/service-classification';
import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';

function makeSeller(overrides: Partial<Seller['customFields']> = {}): Seller {
    return new Seller({
        id: 10,
        name: 'Acme Coaching',
        customFields: {
            status: SellerStatus.PENDING_CONTACT_VERIFICATION,
            emailVerified: false,
            phoneVerified: false,
            testIntegrationVerified: false,
            liveCredentialsConfigured: false,
            livePaymentsEnabled: false,
            primaryChannelId: 42,
            ...overrides,
        },
    });
}

describe('SellerReadinessPolicy', () => {
    const policy = new SellerReadinessPolicy();

    it('blocks all capabilities until ACTIVE and contact verified', () => {
        const pending = makeSeller({
            status: SellerStatus.PENDING_REVIEW,
            emailVerified: true,
            phoneVerified: true,
            livePaymentsEnabled: true,
        });
        const view = policy.evaluate(pending);
        expect(view.canPublishListings).toBe(false);
        expect(view.canAcceptPostpaidEnquiries).toBe(false);
        expect(view.canAcceptPrepaidPayments).toBe(false);
        expect(view.canUseBbb).toBe(false);
    });

    it('allows postpaid enquiries and listing publication when ACTIVE + contacts verified without payment credentials', () => {
        const activeWithoutPayments = makeSeller({
            status: SellerStatus.ACTIVE,
            emailVerified: true,
            phoneVerified: true,
            testIntegrationVerified: false,
            livePaymentsEnabled: false,
        });
        const view = policy.evaluate(activeWithoutPayments);
        expect(view.canPublishListings).toBe(true);
        expect(view.canAcceptPostpaidEnquiries).toBe(true);
        expect(view.canUseBbb).toBe(true);
        expect(view.canAcceptPrepaidPayments).toBe(false);
    });

    it('enables prepaid payments when ACTIVE + contacts verified + test or live payments ready', () => {
        const testReady = policy.evaluate(
            makeSeller({
                status: SellerStatus.ACTIVE,
                emailVerified: true,
                phoneVerified: true,
                testIntegrationVerified: true,
            }),
        );
        expect(testReady.canAcceptPrepaidPayments).toBe(true);

        const suspended = policy.evaluate(
            makeSeller({
                status: SellerStatus.SUSPENDED,
                emailVerified: true,
                phoneVerified: true,
                livePaymentsEnabled: true,
            }),
        );
        expect(suspended.canPublishListings).toBe(false);
        expect(suspended.canAcceptPrepaidPayments).toBe(false);
    });
});
