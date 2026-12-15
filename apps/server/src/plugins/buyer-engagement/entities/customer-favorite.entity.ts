import { Customer, DeepPartial, EntityId, ID, Product, VendureEntity } from '@vendure/core';
import { Entity, Index, ManyToOne } from 'typeorm';

/**
 * A Product a logged-in Customer has saved (the wishlist). ADR-004, DEC-070, DEC-072.
 *
 * Belongs to the Customer, not to a Channel, and is deliberately **not** `ChannelAware`: a seller
 * Role scoped to a Channel must never be able to read it. A Customer is one entity across
 * Channels (Vendure assigns the same Customer to a seller Channel when the same email registers
 * there), so one buyer has one saved list. What a request can see or change of it is decided by the
 * **active Channel** in the service: on a seller's branded storefront only that seller's Products
 * are listed, counted in `favoriteProductIds`, added or removed; on the marketplace (Default
 * Channel) all of them. The unique index is what makes adding twice, or two concurrent adds, leave
 * exactly one row.
 */
@Entity('customer_favorite')
@Index(['customerId', 'productId'], { unique: true })
@Index(['customerId', 'createdAt'])
export class CustomerFavorite extends VendureEntity {
    constructor(input?: DeepPartial<CustomerFavorite>) {
        super(input);
    }

    @ManyToOne(() => Customer, { nullable: false, onDelete: 'CASCADE' })
    customer: Customer;

    @EntityId()
    customerId: ID;

    @ManyToOne(() => Product, { nullable: false, onDelete: 'CASCADE' })
    product: Product;

    @Index()
    @EntityId()
    productId: ID;
}
