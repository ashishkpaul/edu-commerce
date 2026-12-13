import { Injector, LanguageCode, PaymentMethodHandler } from '@vendure/core';

import { RAZORPAY_MARKETPLACE_PAYMENT_HANDLER_CODE } from '../constants';
import { RazorpayCheckoutService } from '../services/razorpay-checkout.service';
import { RazorpayRefundService } from '../services/razorpay-refund.service';
import { PaymentPurpose } from '../types';

let checkoutService: RazorpayCheckoutService;
let refundService: RazorpayRefundService;

/**
 * Flow A (PLUGIN-ROADMAP P1):
 * Handles Default Channel marketplace aggregate Orders only.
 * Rejects any seller Channel order or order tagged SELLER_DIRECT.
 */
export const marketplacePaymentHandler = new PaymentMethodHandler({
    code: RAZORPAY_MARKETPLACE_PAYMENT_HANDLER_CODE,
    description: [
        {
            languageCode: LanguageCode.en,
            value: 'Razorpay Marketplace Aggregate Payment (Flow A)',
        },
    ],
    args: {},
    init(injector: Injector) {
        checkoutService = injector.get(RazorpayCheckoutService);
        refundService = injector.get(RazorpayRefundService);
    },
    async createPayment(ctx, order, amount, _args, metadata) {
        const meta = (metadata ?? {}) as Record<string, unknown>;
        const result = await checkoutService.settleVerifiedPayment(ctx, {
            order,
            expectedPurpose: PaymentPurpose.MARKETPLACE_AGGREGATE,
            expectedAmountMinorUnits: amount,
            razorpayOrderId: String(meta.razorpayOrderId ?? ''),
            razorpayPaymentId: String(meta.razorpayPaymentId ?? ''),
            razorpaySignature:
                typeof meta.razorpaySignature === 'string' ? meta.razorpaySignature : null,
        });

        if (!result.success) {
            const errorMessage = result.errorMessage ?? 'Payment failed';
            if (result.state === 'Declined') {
                return { amount, state: 'Declined', errorMessage, metadata: result.metadata };
            }
            return { amount, state: 'Error', errorMessage, metadata: result.metadata };
        }

        return {
            amount,
            state: 'Settled',
            transactionId: result.transactionId,
            metadata: result.metadata,
        };
    },
    async settlePayment() {
        return { success: true };
    },
    async cancelPayment() {
        return { success: true };
    },
    async createRefund(ctx, input, amount, order, payment) {
        return refundService.executeRefund(ctx, {
            input,
            amount,
            order,
            payment,
            expectedPurpose: PaymentPurpose.MARKETPLACE_AGGREGATE,
        });
    },
});
