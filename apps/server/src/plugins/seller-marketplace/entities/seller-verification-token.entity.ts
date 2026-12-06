import { DeepPartial, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { VerificationTokenPurpose } from '../catalogue/service-classification';

@Entity('seller_verification_token')
@Index('IDX_seller_verification_token_seller_purpose', ['sellerId', 'purpose'])
export class SellerVerificationToken extends VendureEntity {
    constructor(input?: DeepPartial<SellerVerificationToken>) {
        super(input);
    }

    @Index('IDX_seller_verification_token_seller')
    @Column({ type: 'int' })
    sellerId: ID;

    @Column({ type: 'varchar', length: 48 })
    purpose: VerificationTokenPurpose;

    @Column({ type: 'varchar', length: 255 })
    targetIdentifier: string;

    @Index('IDX_seller_verification_token_hash', { unique: true })
    @Column({ type: 'varchar', length: 128 })
    tokenHash: string;

    @Column({ type: Date })
    expiresAt: Date;

    @Column({ type: Date, nullable: true })
    consumedAt: Date | null;

    @Column({ type: 'int', default: 0 })
    attemptCount: number;

    @Column({ type: 'int', default: 5 })
    maxAttempts: number;

    @Column({ type: Date, nullable: true })
    lastAttemptAt: Date | null;
}
