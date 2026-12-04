import { DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { ServiceEnquiryStatus } from '../catalogue/service-classification';

export type EnquiryAuditActorType = 'BUYER' | 'SELLER_ADMIN' | 'PORTAL_ADMIN' | 'SYSTEM';

@Entity('service_enquiry_audit')
@Index('IDX_service_enquiry_audit_enquiry', ['enquiryId', 'createdAt'])
export class ServiceEnquiryAudit extends VendureEntity {
    constructor(input?: DeepPartial<ServiceEnquiryAudit>) {
        super(input);
    }

    @Column({ type: 'int' })
    enquiryId: ID;

    @Index('IDX_service_enquiry_audit_channel')
    @Column({ type: 'int' })
    channelId: ID;

    @Column({ type: 'varchar', length: 32 })
    actorType: EnquiryAuditActorType;

    @Column({ type: 'int', nullable: true })
    actorId: ID | null;

    @Column({ type: 'varchar', length: 48, nullable: true })
    previousStatus: ServiceEnquiryStatus | null;

    @Column({ type: 'varchar', length: 48 })
    newStatus: ServiceEnquiryStatus;

    @Column({ type: 'text', nullable: true })
    note: string | null;

    @Column({ type: 'simple-json', nullable: true })
    metadata: Record<string, unknown> | null;
}
