import { Seller } from '@vendure/core';
import { describe, expect, it } from 'vitest';

import { SellerStatus } from '../../catalogue/service-classification';
import { SellerReadinessPolicy } from '../../onboarding/seller-readiness.policy';
import { resolveSellerMarketplaceOptions } from '../../seller-marketplace.options';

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
    const defaultPolicy = new SellerReadinessPolicy(resolveSellerMarketplaceOptions());
    const phoneRequiredPolicy = new SellerReadinessPolicy(
        resolveSellerMarketplaceOptions({ requirePhoneVerification: true }),
    );

    it('blocks all capabilities until ACTIVE and contact verified', () => {
        const pending = makeSeller({
            status: SellerStatus.PENDING_REVIEW,
            emailVerified: true,
            phoneVerified: true,
            livePaymentsEnabled: true,
        });
        const view = defaultPolicy.evaluate(pending);
        expect(view.canPublishListings).toBe(false);
        expect(view.canAcceptPostpaidEnquiries).toBe(false);
        expect(view.canAcceptPrepaidPayments).toBe(false);
        expect(view.canUseBbb).toBe(false);
    });

    it('allows ACTIVE email-verified sellers to publish listings and accept postpaid enquiries when phone verification is optional (ADR-008)', () => {
        const autoProvisioned = makeSeller({
            status: SellerStatus.ACTIVE,
            emailVerified: true,
            phoneVerified: false,
            testIntegrationVerified: false,
            livePaymentsEnabled: false,
        });
        const view = defaultPolicy.evaluate(autoProvisioned);
        expect(view.canPublishListings).toBe(true);
        expect(view.canAcceptPostpaidEnquiries).toBe(true);
        expect(view.canUseBbb).toBe(true);
        expect(view.canAcceptPrepaidPayments).toBe(false);
    });

    it('requires phoneVerified when requirePhoneVerification is enabled', () => {
        const emailOnly = makeSeller({
            status: SellerStatus.ACTIVE,
            emailVerified: true,
            phoneVerified: false,
            livePaymentsEnabled: true,
        });
        const blocked = phoneRequiredPolicy.evaluate(emailOnly);
        expect(blocked.canPublishListings).toBe(false);
        expect(blocked.canAcceptPostpaidEnquiries).toBe(false);
        expect(blocked.canAcceptPrepaidPayments).toBe(false);

        const bothVerified = makeSeller({
            status: SellerStatus.ACTIVE,
            emailVerified: true,
            phoneVerified: true,
        });
        const allowed = phoneRequiredPolicy.evaluate(bothVerified);
        expect(allowed.canPublishListings).toBe(true);
        expect(allowed.canAcceptPostpaidEnquiries).toBe(true);
    });

    it('enables prepaid payments when ACTIVE + contacts verified + test or live payments ready', () => {
        const testReady = defaultPolicy.evaluate(
            makeSeller({
                status: SellerStatus.ACTIVE,
                emailVerified: true,
                phoneVerified: false,
                testIntegrationVerified: true,
            }),
        );
        expect(testReady.canAcceptPrepaidPayments).toBe(true);

        const suspended = defaultPolicy.evaluate(
            makeSeller({
                status: SellerStatus.SUSPENDED,
                emailVerified: true,
                phoneVerified: true,
                livePaymentsEnabled: true,
            }),
        );
        expect(suspended.canPublishListings).toBe(false);
        expect(suspended.canAcceptPrepaidPayments).toBe(false);
        expect(suspended.canListPhysicalGoods).toBe(false);
    });

    it('requires shipFromPostalCode, shippingConfiguredAt, and prepaid readiness for canListPhysicalGoods', () => {
        const missingShipping = defaultPolicy.evaluate(
            makeSeller({
                status: SellerStatus.ACTIVE,
                emailVerified: true,
                livePaymentsEnabled: true,
                shipFromPostalCode: null,
                shippingConfiguredAt: null,
            }),
        );
        expect(missingShipping.canAcceptPrepaidPayments).toBe(true);
        expect(missingShipping.canListPhysicalGoods).toBe(false);

        const configured = defaultPolicy.evaluate(
            makeSeller({
                status: SellerStatus.ACTIVE,
                emailVerified: true,
                livePaymentsEnabled: true,
                shipFromPostalCode: '110001',
                shippingConfiguredAt: new Date(),
            }),
        );
        expect(configured.canListPhysicalGoods).toBe(true);
    });
});
