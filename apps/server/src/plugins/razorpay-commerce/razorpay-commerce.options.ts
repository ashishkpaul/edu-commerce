import {
    DEFAULT_HTTP_TIMEOUT_MS,
    DEFAULT_LINKED_ACCOUNT_COOLING_HOURS,
    DEFAULT_PER_ORDER_FEE_PAISE,
    DEFAULT_WEBHOOK_LEASE_SECONDS,
    DEFAULT_WEBHOOK_MAX_ATTEMPTS,
} from './constants';
import { FeeMode } from './types';

export interface RazorpayCommercePluginOptions {
    /**
     * Master AES-256-GCM key used to encrypt merchant credentials at rest.
     * Read from `RAZORPAY_CREDENTIAL_ENCRYPTION_KEY` in `vendure-config.ts`.
     */
    encryptionKey?: string;
    /**
     * Previous master key retained during key rotation (P5).
     * Read from `RAZORPAY_CREDENTIAL_ENCRYPTION_KEY_PREVIOUS` in `vendure-config.ts`.
     */
    previousEncryptionKey?: string;
    /**
     * Permits deterministic development fallback encryption key ONLY when `isDev === true`.
     */
    allowDevFallbackKey?: boolean;
    /** Platform Razorpay key_id for Flow A (Default Channel marketplace aggregate checkout). */
    platformKeyId?: string;
    /** Platform Razorpay key_secret for Flow A. */
    platformKeySecret?: string;
    /** Platform Razorpay webhook secret for `/webhooks/razorpay`. */
    platformWebhookSecret?: string;
    /** Razorpay REST API base URL (defaults to `https://api.razorpay.com/v1`). */
    apiBaseUrl?: string;
    /** Timeout in ms for outbound Razorpay HTTP calls. */
    httpTimeoutMs?: number;
    /** Maximum inbox processing attempts before publishing `RazorpayInboxExhaustedEvent` (P7). */
    webhookMaxAttempts?: number;
    /** Lease duration in seconds while a worker owns a `RazorpayWebhookInbox` row. */
    webhookLeaseSeconds?: number;
    /**
     * Feature gate (PLUGIN-ROADMAP §3.2 / ADR-022):
     * Must be explicitly enabled after marketplace payment design gate closes.
     */
    enableRouteTransfers?: boolean;
    /**
     * Feature gate (ADR-013 §8 / RAZORPAY-ROUTE-SPIKE Task 3):
     * Enables automated buyer refund + linked-account transfer reversal.
     */
    enableAutoRefunds?: boolean;
    /**
     * Feature gate (ADR-022 D1):
     * In 1.0 marketplace aggregate orders disallow promotions/coupons.
     * Keep `false` until ADR-022 D5 funding model is signed off.
     */
    allowMarketplacePromotions?: boolean;
    /** Optional `on_hold` flag on newly created Route transfers. */
    routeTransfersOnHoldByDefault?: boolean;
    /** Minimum cooling hours after linked account activation before transfers release. */
    linkedAccountCoolingHours?: number;
    /** ADR-014 / ADR-023 per-order fee mode (`SHADOW` until Finance/Legal sign-off). */
    feeMode?: FeeMode;
    /** Per seller-order marketplace fee in minor units (default 500 paise = INR 5.00). */
    perOrderFeeMinorUnits?: number;
    /** Gateway fee rate in basis points for shadow/ledger estimation (default 200 bps = 2%). */
    gatewayFeeBps?: number;
    /** Route transfer fee rate in basis points (default 25 bps = 0.25%). */
    transferFeeBps?: number;
    /** GST rate in basis points on Razorpay fees (default 1800 bps = 18%). */
    feeGstBps?: number;
    /** Number of recent Razorpay settlements to fetch during scheduled reconciliation. */
    reconciliationFetchCount?: number;
}

export interface ResolvedRazorpayCommercePluginOptions {
    encryptionKey?: string;
    previousEncryptionKey?: string;
    allowDevFallbackKey: boolean;
    platformKeyId?: string;
    platformKeySecret?: string;
    platformWebhookSecret?: string;
    apiBaseUrl: string;
    httpTimeoutMs: number;
    webhookMaxAttempts: number;
    webhookLeaseSeconds: number;
    enableRouteTransfers: boolean;
    enableAutoRefunds: boolean;
    allowMarketplacePromotions: boolean;
    routeTransfersOnHoldByDefault: boolean;
    linkedAccountCoolingHours: number;
    feeMode: FeeMode;
    perOrderFeeMinorUnits: number;
    gatewayFeeBps: number;
    transferFeeBps: number;
    feeGstBps: number;
    reconciliationFetchCount: number;
}

export function resolveRazorpayCommerceOptions(
    options: RazorpayCommercePluginOptions = {},
): ResolvedRazorpayCommercePluginOptions {
    return {
        encryptionKey: options.encryptionKey?.trim() || undefined,
        previousEncryptionKey: options.previousEncryptionKey?.trim() || undefined,
        allowDevFallbackKey: Boolean(options.allowDevFallbackKey),
        platformKeyId: options.platformKeyId?.trim() || undefined,
        platformKeySecret: options.platformKeySecret?.trim() || undefined,
        platformWebhookSecret: options.platformWebhookSecret?.trim() || undefined,
        apiBaseUrl: (options.apiBaseUrl?.trim() || 'https://api.razorpay.com/v1').replace(/\/+$/, ''),
        httpTimeoutMs:
            typeof options.httpTimeoutMs === 'number' && options.httpTimeoutMs > 0
                ? options.httpTimeoutMs
                : DEFAULT_HTTP_TIMEOUT_MS,
        webhookMaxAttempts:
            typeof options.webhookMaxAttempts === 'number' && options.webhookMaxAttempts > 0
                ? options.webhookMaxAttempts
                : DEFAULT_WEBHOOK_MAX_ATTEMPTS,
        webhookLeaseSeconds:
            typeof options.webhookLeaseSeconds === 'number' && options.webhookLeaseSeconds > 0
                ? options.webhookLeaseSeconds
                : DEFAULT_WEBHOOK_LEASE_SECONDS,
        enableRouteTransfers: Boolean(options.enableRouteTransfers),
        enableAutoRefunds: Boolean(options.enableAutoRefunds),
        allowMarketplacePromotions: Boolean(options.allowMarketplacePromotions),
        routeTransfersOnHoldByDefault: Boolean(options.routeTransfersOnHoldByDefault),
        linkedAccountCoolingHours:
            typeof options.linkedAccountCoolingHours === 'number' &&
            options.linkedAccountCoolingHours >= 0
                ? options.linkedAccountCoolingHours
                : DEFAULT_LINKED_ACCOUNT_COOLING_HOURS,
        feeMode: options.feeMode ?? FeeMode.SHADOW,
        perOrderFeeMinorUnits:
            typeof options.perOrderFeeMinorUnits === 'number' &&
            options.perOrderFeeMinorUnits >= 0
                ? options.perOrderFeeMinorUnits
                : DEFAULT_PER_ORDER_FEE_PAISE,
        gatewayFeeBps:
            typeof options.gatewayFeeBps === 'number' && options.gatewayFeeBps >= 0
                ? options.gatewayFeeBps
                : 200,
        transferFeeBps:
            typeof options.transferFeeBps === 'number' && options.transferFeeBps >= 0
                ? options.transferFeeBps
                : 25,
        feeGstBps:
            typeof options.feeGstBps === 'number' && options.feeGstBps >= 0
                ? options.feeGstBps
                : 1800,
        reconciliationFetchCount:
            typeof options.reconciliationFetchCount === 'number' &&
            options.reconciliationFetchCount > 0
                ? options.reconciliationFetchCount
                : 25,
    };
}
