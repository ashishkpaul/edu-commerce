export enum SellerStatus {
    PENDING_CONTACT_VERIFICATION = 'PENDING_CONTACT_VERIFICATION',
    CONTACT_VERIFIED = 'CONTACT_VERIFIED',
    PENDING_REVIEW = 'PENDING_REVIEW',
    ACTIVE = 'ACTIVE',
    SUSPENDED = 'SUSPENDED',
    REJECTED = 'REJECTED',
}

/**
 * Pre-provisioning seller application lifecycle (ADR-008).
 * No Vendure entities (Seller/Channel/Role/Administrator) are created
 * until the application reaches PROVISIONED.
 */
export enum SellerApplicationStatus {
    PENDING_OTP = 'PENDING_OTP',
    EMAIL_VERIFIED = 'EMAIL_VERIFIED',
    PROVISIONING = 'PROVISIONING',
    PROVISIONED = 'PROVISIONED',
    PROVISIONING_FAILED = 'PROVISIONING_FAILED',
    EXPIRED = 'EXPIRED',
    REJECTED = 'REJECTED',
}

export enum VerificationTokenPurpose {
    EMAIL_VERIFICATION = 'EMAIL_VERIFICATION',
    PHONE_OTP = 'PHONE_OTP',
}

export enum ServiceClassification {
    PREPAID_SERVICE = 'PREPAID_SERVICE',
    POSTPAID_SERVICE = 'POSTPAID_SERVICE',
    DIGITAL_DOWNLOAD = 'DIGITAL_DOWNLOAD',
    PHYSICAL_GOODS = 'PHYSICAL_GOODS',
}

export enum DeliveryMode {
    LIVE_SESSION = 'LIVE_SESSION',
    DIGITAL_DOWNLOAD = 'DIGITAL_DOWNLOAD',
    IN_PERSON = 'IN_PERSON',
    ASYNC_SERVICE = 'ASYNC_SERVICE',
    SHIPPED = 'SHIPPED',
}

export enum PricingDisplayMode {
    FIXED = 'FIXED',
    FROM = 'FROM',
    INDICATIVE = 'INDICATIVE',
    ON_REQUEST = 'ON_REQUEST',
}

export enum ServiceEnquiryStatus {
    NEW = 'NEW',
    ACKNOWLEDGED = 'ACKNOWLEDGED',
    CONTACTED = 'CONTACTED',
    CONVERTED = 'CONVERTED',
    CLOSED = 'CLOSED',
    COMPLETION_REPORTED = 'COMPLETION_REPORTED',
    BUYER_CONFIRMED = 'BUYER_CONFIRMED',
    BUYER_DISPUTED = 'BUYER_DISPUTED',
    REVIEW_ELIGIBLE = 'REVIEW_ELIGIBLE',
    UNDER_REVIEW = 'UNDER_REVIEW',
    REVIEW_SUBMITTED = 'REVIEW_SUBMITTED',
}

export const POSTPAID_EXTERNAL_SETTLEMENT_NOTICE =
    'Payment is agreed and settled directly between buyer and seller outside Saa9vi. Saa9vi does not collect or verify external postpaid payments.';

export const POSTPAID_REVIEW_DISCLOSURE_LABEL =
    'Buyer-confirmed service completion — payment not verified by Saa9vi.';
