import { Customer, DeepPartial, EntityId, ID, Product, VendureEntity } from '@vendure/core';
import { Entity, Index, ManyToOne } from 'typeorm';

/**
 * A Product a logged-in Customer has saved (the wishlist). ADR-004, DEC-070.
 *
 * Deliberately **not** `ChannelAware`: favorites are private to the buyer, so no Channel scoping
 * (and therefore no seller Role) can ever reach them. The unique index is what makes adding twice,
 * or two concurrent adds, leave exactly one row.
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
