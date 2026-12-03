import { Channel, ChannelAware, DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index, JoinTable, ManyToMany } from 'typeorm';

import {
    PricingDisplayMode,
    ServiceEnquiryStatus,
} from '../catalogue/service-classification';

@Entity('service_enquiry')
@Index('IDX_service_enquiry_channel_status', ['channelId', 'status'])
@Index('IDX_service_enquiry_buyer_customer', ['buyerCustomerId'])
export class ServiceEnquiry extends VendureEntity implements ChannelAware {
    constructor(input?: DeepPartial<ServiceEnquiry>) {
        super(input);
    }

    @Index('IDX_service_enquiry_code', { unique: true })
    @Column({ type: 'varchar', length: 64 })
    code: string;

    @Column({ type: 'int' })
    sellerId: ID;

    /**
     * Authoritative owning seller Channel ID.
     * Always derived server-side from the Product/listing, never from client input.
     */
    @Index('IDX_service_enquiry_channel')
    @Column({ type: 'int' })
    channelId: ID;

    @Column({ type: 'int' })
    productId: ID;

    @Column({ type: 'int', nullable: true })
    productVariantId: ID | null;

    @Column({ type: 'int', nullable: true })
    buyerCustomerId: ID | null;

    @Column({ type: 'varchar', length: 160 })
    buyerName: string;

    @Column({ type: 'varchar', length: 255 })
    buyerEmail: string;

    @Column({ type: 'varchar', length: 48, nullable: true })
    buyerPhone: string | null;

    @Column({ type: 'text' })
    message: string;

    @Column({ type: 'varchar', length: 32, default: PricingDisplayMode.ON_REQUEST })
    pricingDisplayModeSnapshot: PricingDisplayMode;

    @Column({ type: 'varchar', length: 120, nullable: true })
    indicativePriceSnapshot: string | null;

    @Column({ type: 'varchar', length: 48, default: ServiceEnquiryStatus.NEW })
    status: ServiceEnquiryStatus;

    @Column({ type: 'timestamp', nullable: true })
    acknowledgedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    contactedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    convertedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    closedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    notificationSentAt: Date | null;

    // --- Release 1.1 buyer-confirmed postpaid completion fields ---

    @Column({ type: 'timestamp', nullable: true })
    completionReportedAt: Date | null;

    @Column({ type: 'int', nullable: true })
    completionReportedByAdministratorId: ID | null;

    @Column({ type: 'text', nullable: true })
    completionSummary: string | null;

    @Index('IDX_service_enquiry_confirmation_token_hash')
    @Column({ type: 'varchar', length: 128, nullable: true })
    buyerConfirmationTokenHash: string | null;

    @Column({ type: 'timestamp', nullable: true })
    buyerConfirmationExpiresAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    buyerConfirmedAt: Date | null;

    @Column({ type: 'timestamp', nullable: true })
    buyerDisputedAt: Date | null;

    @Column({ type: 'varchar', length: 64, nullable: true })
    disputeCategory: string | null;

    @Column({ type: 'text', nullable: true })
    disputeReason: string | null;

    @Column({ type: 'timestamp', nullable: true })
    disputeResolvedAt: Date | null;

    @Column({ type: 'int', nullable: true })
    disputeResolvedByAdministratorId: ID | null;

    @Column({ type: 'text', nullable: true })
    disputeResolutionNotes: string | null;

    @Column({ type: 'timestamp', nullable: true })
    reviewEligibilityCreatedAt: Date | null;

    @ManyToMany(() => Channel)
    @JoinTable({ name: 'service_enquiry_channels_channel' })
    channels: Channel[];
}
