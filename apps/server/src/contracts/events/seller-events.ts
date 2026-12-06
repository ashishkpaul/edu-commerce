import { ID } from '@vendure/core';

import { RequestContext, VendureEvent } from '@vendure/core';

/**
 * Base payload for all seller email events.
 * Never include raw verification tokens, OTPs, or passwords in plaintext.
 * Tokens are encrypted before inclusion to protect them when persisted in email job queues.
 */
export interface SellerEmailEventPayload {
    readonly eventId: string;
    readonly occurredAt: string;
    readonly sellerId: ID;
    readonly recipientEmail: string;
    readonly sellerName: string;
    readonly channelId?: ID | null;
    /** Channel code for template resolution (optional) */
    readonly channelCode?: string | null;
    /** Storefront URL for links in email templates */
    readonly storefrontUrl?: string;
    /** Dashboard URL for admin links in email templates */
    readonly dashboardUrl?: string;
}

/**
 * Published when a new seller registers through the Shop API.
 * Triggers the seller registration / email verification email flow.
 */
export class SellerRegistrationEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: SellerEmailEventPayload & {
            readonly verificationUrl: string;
            /** Encrypted verification token - safe for persisted job payloads */
            readonly encryptedVerificationToken: string;
            readonly expiresAt: Date;
        },
    ) {
        super();
    }
}

/**
 * Published when a seller requests email verification (resend).
 * Triggers the seller email verification email flow.
 */
export class SellerEmailVerificationEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: SellerEmailEventPayload & {
            readonly verificationUrl: string;
            /** Encrypted verification token - safe for persisted job payloads */
            readonly encryptedVerificationToken: string;
            readonly expiresAt: Date;
        },
    ) {
        super();
    }
}

/**
 * Published when a seller application OTP is issued or resent (Phase 2, ADR-008).
 * The raw OTP is included directly in the payload — it is short-lived (10 min),
 * already hashed in the DB, and only needs to survive the email job queue briefly.
 * No encryption wrapper needed (unlike link tokens which persist indefinitely).
 */
export class SellerApplicationOtpEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: {
            readonly applicationId: string;
            readonly businessName: string;
            readonly recipientEmail: string;
            /** Raw 6-digit OTP — present only in the email job payload, never logged in production. */
            readonly rawOtp: string;
            readonly expiresAt: Date;
            readonly storefrontUrl?: string;
        },
    ) {
        super();
    }
}

/**
 * Published after a seller application is successfully provisioned (ADR-008/009).
 * Triggers the ops notification email (ADR-009) and any other post-provision hooks.
 */
export class SellerProvisionedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: {
            readonly applicationId: string;
            readonly sellerId: ID;
            readonly sellerName: string;
            readonly channelId: ID;
            readonly channelCode: string;
            readonly contactEmail: string;
            readonly provisionedAt: Date;
        },
    ) {
        super();
    }
}

/**
 * Published when a portal administrator approves a seller.
 * Triggers the seller approval email flow.
 */
export class SellerApprovedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: SellerEmailEventPayload & {
            readonly approvedBy?: string | null;
            readonly reason?: string | null;
        },
    ) {
        super();
    }
}

/**
 * Published when a portal administrator rejects a seller.
 * Triggers the seller rejection email flow.
 */
export class SellerRejectedEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: SellerEmailEventPayload & {
            readonly rejectedBy?: string | null;
            readonly reason: string;
        },
    ) {
        super();
    }
}

/**
 * Published when a seller enters PENDING_REVIEW status and requires
 * portal administrator review. Notifies portal administrators.
 */
export class SellerReviewRequiredEvent extends VendureEvent {
    constructor(
        public readonly ctx: RequestContext,
        public readonly payload: SellerEmailEventPayload & {
            readonly reviewedBy?: string | null;
            readonly reason?: string | null;
        },
    ) {
        super();
    }
}