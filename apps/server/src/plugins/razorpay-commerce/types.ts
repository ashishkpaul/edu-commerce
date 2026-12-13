export enum PaymentPurpose {
    MARKETPLACE_AGGREGATE = 'MARKETPLACE_AGGREGATE',
    SELLER_DIRECT = 'SELLER_DIRECT',
}

export enum RazorpayMode {
    TEST = 'test',
    LIVE = 'live',
}

export enum RazorpayAccountStatus {
    UNCONFIGURED = 'UNCONFIGURED',
    TEST_VERIFIED = 'TEST_VERIFIED',
    LIVE_PENDING_VERIFY = 'LIVE_PENDING_VERIFY',
    LIVE_ACTIVE = 'LIVE_ACTIVE',
    SUSPENDED = 'SUSPENDED',
}

export enum LinkedAccountStatus {
    NOT_REGISTERED = 'NOT_REGISTERED',
    CREATED = 'CREATED',
    UNDER_REVIEW = 'UNDER_REVIEW',
    NEEDS_CLARIFICATION = 'NEEDS_CLARIFICATION',
    ACTIVATED = 'ACTIVATED',
    SUSPENDED = 'SUSPENDED',
}

export enum WebhookInboxStatus {
    PENDING = 'PENDING',
    PROCESSING = 'PROCESSING',
    PROCESSED = 'PROCESSED',
    IGNORED = 'IGNORED',
    EXHAUSTED = 'EXHAUSTED',
}

export enum PaymentRecordStatus {
    CREATED = 'CREATED',
    AUTHORIZED = 'AUTHORIZED',
    SETTLED = 'SETTLED',
    PARTIALLY_REFUNDED = 'PARTIALLY_REFUNDED',
    REFUNDED = 'REFUNDED',
    FAILED = 'FAILED',
}

export enum SettlementHoldStatus {
    NOT_REQUIRED = 'NOT_REQUIRED',
    PENDING = 'PENDING',
    HELD = 'HELD',
    TRANSFERRED = 'TRANSFERRED',
    PARTIAL_FAILURE = 'PARTIAL_FAILURE',
    REVERSED = 'REVERSED',
}

export enum RouteTransferStatus {
    PENDING = 'PENDING',
    HELD = 'HELD',
    CREATED = 'CREATED',
    PROCESSED = 'PROCESSED',
    FAILED = 'FAILED',
    PARTIAL_REVERSED = 'PARTIAL_REVERSED',
    REVERSED = 'REVERSED',
}

export enum RefundRecordStatus {
    PENDING = 'PENDING',
    REVERSAL_FAILED = 'REVERSAL_FAILED',
    REFUND_FAILED = 'REFUND_FAILED',
    SETTLED = 'SETTLED',
}

export enum FeeLedgerEntryType {
    GATEWAY_FEE = 'GATEWAY_FEE',
    TRANSFER_FEE = 'TRANSFER_FEE',
    MARKETPLACE_PER_ORDER_SHADOW = 'MARKETPLACE_PER_ORDER_SHADOW',
    MARKETPLACE_PER_ORDER_NETTED = 'MARKETPLACE_PER_ORDER_NETTED',
    REFUND_FEE_ADJUSTMENT = 'REFUND_FEE_ADJUSTMENT',
}

export enum FeeBearer {
    PLATFORM = 'PLATFORM',
    SELLER = 'SELLER',
}

export enum FeeMode {
    SHADOW = 'SHADOW',
    NETTED = 'NETTED',
}

export enum ReconciliationStatus {
    MATCHED = 'MATCHED',
    DRIFT = 'DRIFT',
    PENDING = 'PENDING',
}

declare module '@vendure/core/dist/entity/custom-entity-fields' {
    interface CustomOrderFields {
        paymentPurpose?: PaymentPurpose | null;
        razorpaySettlementStatus?: SettlementHoldStatus | null;
    }

    interface CustomSellerFields {
        razorpayLinkedAccountId?: string | null;
    }
}

export interface DecryptedRazorpayCredentials {
    keyId: string;
    keySecret: string;
    webhookSecret?: string;
    mode: RazorpayMode;
}

export interface RazorpayGatewayOrderResult {
    razorpayOrderId: string;
    orderCode: string;
    amountMinorUnits: number;
    currencyCode: string;
    keyId: string;
    paymentPurpose: PaymentPurpose;
    mode: RazorpayMode;
}

export interface VerifyRazorpayPaymentInput {
    orderCode: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature?: string | null;
}
