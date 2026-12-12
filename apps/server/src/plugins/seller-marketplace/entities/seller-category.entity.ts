import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { ServiceClassification } from '../catalogue/service-classification';

/**
 * Platform-governed seller category definition (ADR-012).
 * Maps high-level storefront/seller categories to underlying Vendure Facets
 * and Collections plus optional allowed ServiceClassifications.
 */
@Entity('seller_category')
export class SellerCategory extends VendureEntity {
    constructor(input?: DeepPartial<SellerCategory>) {
        super(input);
    }

    @Index('UQ_seller_category_code', { unique: true })
    @Column({ type: 'varchar', length: 64 })
    code: string;

    @Column({ type: 'varchar', length: 160 })
    name: string;

    @Column({ type: 'text', nullable: true })
    description: string | null;

    /** Vendure Facet IDs provisioned into assigned seller Channels. */
    @Column({ type: 'simple-json', nullable: true })
    facetIds: string[] | null;

    /** Vendure Collection IDs provisioned (with ancestors) into assigned seller Channels. */
    @Column({ type: 'simple-json', nullable: true })
    collectionIds: string[] | null;

    /** Optional subset of ServiceClassifications allowed for sellers in this category. */
    @Column({ type: 'simple-json', nullable: true })
    allowedClassifications: ServiceClassification[] | null;

    @Index('IDX_seller_category_active')
    @Column({ type: 'boolean', default: true })
    isActive: boolean;

    @Column({ type: 'int', default: 0 })
    sortOrder: number;
}
