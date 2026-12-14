import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { RazorpayAdminResolver } from './api/admin-api/razorpay-admin.resolver';
import { razorpayAdminApiSchema } from './api/admin-api/schema';
import { RazorpayShopResolver } from './api/shop-api/razorpay-shop.resolver';
import { razorpayShopApiSchema } from './api/shop-api/schema';
import { RAZORPAY_COMMERCE_PLUGIN_OPTIONS } from './constants';
import { RazorpayWebhookController } from './controllers/razorpay-webhook.controller';
import { RazorpayFeeLedgerEntry } from './entities/razorpay-fee-ledger-entry.entity';
import { RazorpayMerchantAccount } from './entities/razorpay-merchant-account.entity';
import { RazorpayPaymentRecord } from './entities/razorpay-payment-record.entity';
import { RazorpayRefundRecord } from './entities/razorpay-refund-record.entity';
import { RazorpayRouteTransfer } from './entities/razorpay-route-transfer.entity';
import { RazorpaySettlementBatch } from './entities/razorpay-settlement-batch.entity';
import { RazorpayWebhookInbox } from './entities/razorpay-webhook-inbox.entity';
import {
    orderRazorpayCustomFields,
    sellerRazorpayCustomFields,
} from './fields/order-custom-fields';
import { marketplacePaymentHandler } from './handlers/marketplace-payment.handler';
import { sellerPaymentHandler } from './handlers/seller-payment.handler';
import { RAZORPAY_COMMERCE_CUSTOM_PERMISSIONS } from './permissions';
import {
    RazorpayCommercePluginOptions,
    ResolvedRazorpayCommercePluginOptions,
    resolveRazorpayCommerceOptions,
} from './razorpay-commerce.options';
import { CredentialCipherService } from './services/credential-cipher.service';
import { RazorpayAccountService } from './services/razorpay-account.service';
import { RazorpayCheckoutService } from './services/razorpay-checkout.service';
import { RazorpayHttpClient } from './services/razorpay-http.client';
import {
    razorpayReconciliationScheduledTask,
    RazorpayReconciliationService,
} from './services/razorpay-reconciliation.service';
import { RazorpayRefundService } from './services/razorpay-refund.service';
import { RazorpayRouteSettlementService } from './services/razorpay-route-settlement.service';
import {
    razorpayInboxRecoveryScheduledTask,
    RazorpayWebhookService,
} from './services/razorpay-webhook.service';

@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [
        RazorpayMerchantAccount,
        RazorpayPaymentRecord,
        RazorpayWebhookInbox,
        RazorpayRouteTransfer,
        RazorpayRefundRecord,
        RazorpaySettlementBatch,
        RazorpayFeeLedgerEntry,
    ],
    controllers: [RazorpayWebhookController],
    providers: [
        {
            provide: RAZORPAY_COMMERCE_PLUGIN_OPTIONS,
            useFactory: () => RazorpayCommercePlugin.options,
        },
        CredentialCipherService,
        RazorpayHttpClient,
        RazorpayAccountService,
        RazorpayCheckoutService,
        RazorpayRouteSettlementService,
        RazorpayRefundService,
        RazorpayWebhookService,
        RazorpayReconciliationService,
    ],
    exports: [
        CredentialCipherService,
        RazorpayAccountService,
        RazorpayCheckoutService,
        RazorpayRouteSettlementService,
        RazorpayRefundService,
        RazorpayWebhookService,
        RazorpayReconciliationService,
    ],
    shopApiExtensions: {
        schema: razorpayShopApiSchema,
        resolvers: [RazorpayShopResolver],
    },
    adminApiExtensions: {
        schema: razorpayAdminApiSchema,
        resolvers: [RazorpayAdminResolver],
    },
    configuration: config => {
        const existingPerms = new Set(
            (config.authOptions.customPermissions ?? []).map(p => p.Permission),
        );
        config.authOptions.customPermissions = [
            ...(config.authOptions.customPermissions ?? []),
            ...RAZORPAY_COMMERCE_CUSTOM_PERMISSIONS.filter(
                p => !existingPerms.has(p.Permission),
            ),
        ];

        config.customFields.Order.push(...orderRazorpayCustomFields);
        config.customFields.Seller.push(...sellerRazorpayCustomFields);

        const existingHandlers = config.paymentOptions.paymentMethodHandlers ?? [];
        const existingCodes = new Set(existingHandlers.map(h => h.code));
        const handlersToAdd = [marketplacePaymentHandler, sellerPaymentHandler].filter(
            h => !existingCodes.has(h.code),
        );
        config.paymentOptions.paymentMethodHandlers = [
            ...existingHandlers,
            ...handlersToAdd,
        ];

        config.schedulerOptions.tasks = [
            ...(config.schedulerOptions.tasks ?? []),
            razorpayReconciliationScheduledTask,
            razorpayInboxRecoveryScheduledTask,
        ];

        return config;
    },
    compatibility: '>=3.0.0',
})
export class RazorpayCommercePlugin {
    /** @internal */
    static options: ResolvedRazorpayCommercePluginOptions = resolveRazorpayCommerceOptions();

    static init(
        options: RazorpayCommercePluginOptions = {},
    ): Type<RazorpayCommercePlugin> {
        this.options = resolveRazorpayCommerceOptions(options);
        return RazorpayCommercePlugin;
    }
}
