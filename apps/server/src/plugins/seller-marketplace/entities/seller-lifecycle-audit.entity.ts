import { DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { SellerStatus } from '../catalogue/service-classification';

export type SellerLifecycleActorType = 'SYSTEM' | 'SELLER' | 'PORTAL_ADMIN';

@Entity('seller_lifecycle_audit')
@Index('IDX_seller_lifecycle_audit_seller', ['sellerId', 'createdAt'])
export class SellerLifecycleAudit extends VendureEntity {
    constructor(input?: DeepPartial<SellerLifecycleAudit>) {
        super(input);
    }

    @Column({ type: 'int' })
    sellerId: ID;

    @Index('IDX_seller_lifecycle_audit_channel')
    @Column({ type: 'int', nullable: true })
    channelId: ID | null;

    @Column({ type: 'int', nullable: true })
    actorAdministratorId: ID | null;

    @Column({ type: 'varchar', length: 32 })
    actorType: SellerLifecycleActorType;

    @Column({ type: 'varchar', length: 64, nullable: true })
    previousStatus: SellerStatus | null;

    @Column({ type: 'varchar', length: 64 })
    newStatus: SellerStatus;

    @Column({ type: 'text', nullable: true })
    reason: string | null;

    @Column({ type: 'simple-json', nullable: true })
    metadata: Record<string, unknown> | null;
}
