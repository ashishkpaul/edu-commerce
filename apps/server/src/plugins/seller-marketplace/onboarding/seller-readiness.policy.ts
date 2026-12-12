import { Inject, Injectable, Optional } from '@nestjs/common';
import { Seller } from '@vendure/core';

import { SellerStatus } from '../catalogue/service-classification';
import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';
import { SellerReadinessView } from '../types';

/**
 * Pure policy evaluating independent seller lifecycle and payment readiness axes.
 * Deliberately keeps `status`, `testIntegrationVerified`, `liveCredentialsConfigured`,
 * and `livePaymentsEnabled` orthogonal.
 *
 * `ACTIVE` means the seller has verified required contact channels (email, plus
 * phone only when `requirePhoneVerification` is enabled) and may publish listings,
 * accept postpaid enquiries, and use BBB. Prepaid payments additionally require
 * `livePaymentsEnabled` or `testIntegrationVerified`.
 */
@Injectable()
export class SellerReadinessPolicy {
    constructor(
        @Optional()
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options?: ResolvedSellerMarketplacePluginOptions,
    ) {}

    evaluate(seller: Seller): SellerReadinessView {
        const cf = seller.customFields ?? {};
        const status = cf.status ?? SellerStatus.PENDING_CONTACT_VERIFICATION;
        const emailVerified = Boolean(cf.emailVerified);
        const phoneVerified = Boolean(cf.phoneVerified);
        const requirePhone = this.options?.requirePhoneVerification ?? false;
        const testIntegrationVerified = Boolean(cf.testIntegrationVerified);
        const liveCredentialsConfigured = Boolean(cf.liveCredentialsConfigured);
        const livePaymentsEnabled = Boolean(cf.livePaymentsEnabled);
        const isActive = status === SellerStatus.ACTIVE;

        const contactVerified = emailVerified && (!requirePhone || phoneVerified);
        const canPublishListings = isActive && contactVerified;
        const canAcceptPostpaidEnquiries = canPublishListings;
        const canAcceptPrepaidPayments =
            canPublishListings && (livePaymentsEnabled || testIntegrationVerified);
        const shipFromPostalCode = cf.shipFromPostalCode?.trim() || null;
        const shippingConfiguredAt = cf.shippingConfiguredAt ?? null;
        const canListPhysicalGoods =
            canAcceptPrepaidPayments &&
            Boolean(shipFromPostalCode) &&
            Boolean(shippingConfiguredAt);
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
            canListPhysicalGoods,
            canUseBbb,
            approvedAt: cf.approvedAt ?? null,
            statusReason: cf.statusReason ?? null,
            shipFromPostalCode,
            shippingConfiguredAt,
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

    canListPhysicalGoods(seller: Seller): boolean {
        return this.evaluate(seller).canListPhysicalGoods;
    }
}
