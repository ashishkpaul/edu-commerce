import { Injectable } from '@nestjs/common';
import { Seller } from '@vendure/core';

import { SellerStatus } from '../catalogue/service-classification';
import { SellerReadinessView } from '../types';

/**
 * Pure policy evaluating independent seller lifecycle and payment readiness axes.
 * Deliberately keeps `status`, `testIntegrationVerified`, `liveCredentialsConfigured`,
 * and `livePaymentsEnabled` orthogonal.
 */
@Injectable()
export class SellerReadinessPolicy {
    evaluate(seller: Seller): SellerReadinessView {
        const cf = seller.customFields ?? {};
        const status = cf.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;
        const emailVerified = Boolean(cf.emailVerified);
        const phoneVerified = Boolean(cf.phoneVerified);
        const testIntegrationVerified = Boolean(cf.testIntegrationVerified);
        const liveCredentialsConfigured = Boolean(cf.liveCredentialsConfigured);
        const livePaymentsEnabled = Boolean(cf.livePaymentsEnabled);
        const isActive = status === SellerStatus.ACTIVE;

        const canPublishListings = isActive && emailVerified && phoneVerified;
        const canAcceptPostpaidEnquiries = canPublishListings;
        const canAcceptPrepaidPayments =
            canPublishListings && (livePaymentsEnabled || testIntegrationVerified);
        const canUseBbb = canPublishListings;

        return {
            sellerId: seller.id,
            sellerName: seller.name,
            channelId: cf.primaryChannelId ?? null,
            status,
            emailVerified,
            phoneVerified,
            testIntegrationVerified,
            liveCredentialsConfigured,
            livePaymentsEnabled,
            canPublishListings,
            canAcceptPrepaidPayments,
            canAcceptPostpaidEnquiries,
            canUseBbb,
            approvedAt: cf.approvedAt ?? null,
            statusReason: cf.statusReason ?? null,
        };
    }

    canPublishListings(seller: Seller): boolean {
        return this.evaluate(seller).canPublishListings;
    }

    canAcceptPostpaidEnquiries(seller: Seller): boolean {
        return this.evaluate(seller).canAcceptPostpaidEnquiries;
    }

    canAcceptPrepaidPayments(seller: Seller): boolean {
        return this.evaluate(seller).canAcceptPrepaidPayments;
    }
}
