import { DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { SellerApplicationStatus } from '../catalogue/service-classification';

/**
 * Pre-provisioning seller application (ADR-008: verify-then-provision).
 *
 * This entity captures everything needed to verify an applicant's identity
 * and provision a Seller/Channel/Role/Administrator AFTER email OTP is confirmed.
 * No Vendure commerce entities are created until the application reaches PROVISIONED.
 *
 * Lifecycle: PENDING_OTP → EMAIL_VERIFIED → PROVISIONED
 *                       ↘ EXPIRED
 *                       ↘ REJECTED (admin action)
 */
@Entity('seller_application')
export class SellerApplication extends VendureEntity {
    constructor(input?: DeepPartial<SellerApplication>) {
        super(input);
    }

    // ── Applicant identity ─────────────────────────────────────────────────

    @Column({ type: 'varchar', length: 255 })
    businessName: string;

    @Index('IDX_seller_application_email', { unique: false })
    @Column({ type: 'varchar', length: 255 })
    email: string;

    /** Phone stored for contact; not verified in Release 1.0 (ADR-008 §2). */
    @Column({ type: 'varchar', length: 32, nullable: true })
    phone: string | null;

    /** bcrypt hash of the applicant's chosen dashboard password. */
    @Column({ type: 'varchar', length: 255 })
    passwordHash: string;

    // ── Email OTP fields ───────────────────────────────────────────────────

    /** SHA-256 hash of the raw OTP. Never store the raw OTP. */
    @Column({ type: 'varchar', length: 128, nullable: true })
    otpHash: string | null;

    @Column({ type: 'timestamp', nullable: true })
    otpExpiresAt: Date | null;

    @Column({ type: 'int', default: 0 })
    otpAttempts: number;

    @Column({ type: 'timestamp', nullable: true })
    otpSentAt: Date | null;

    // ── Lifecycle ──────────────────────────────────────────────────────────

    @Index('IDX_seller_application_status')
    @Column({
        type: 'varchar',
        length: 32,
        default: SellerApplicationStatus.PENDING_OTP,
    })
    status: SellerApplicationStatus;

    // ── Post-provisioning link ─────────────────────────────────────────────

    /**
     * Set to the provisioned Vendure Channel's ID after PROVISIONED.
     * Null while the application is not yet provisioned.
     */
    @Column({ type: 'int', nullable: true })
    provisionedChannelId: ID | null;

    // ── Audit ──────────────────────────────────────────────────────────────

    @Column({ type: 'varchar', length: 255, nullable: true })
    rejectionReason: string | null;

    @Column({ type: 'timestamp', nullable: true })
    provisionedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    rejectedAt: Date | null;
}
