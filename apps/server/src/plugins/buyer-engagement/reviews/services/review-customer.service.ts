import { Injectable } from '@nestjs/common';
import { Customer, CustomerService, ForbiddenError, RequestContext } from '@vendure/core';

/**
 * The one place that turns a Shop API session into a Customer for every review mutation (R1, F3).
 * The Customer is never an argument. A missing session, or a user that is not a Customer (an
 * administrator on the Shop API, for example), fails closed.
 */
@Injectable()
export class ReviewCustomerService {
    constructor(private readonly customerService: CustomerService) {}

    async requireCustomer(ctx: RequestContext): Promise<Customer> {
        if (!ctx.activeUserId) {
            throw new ForbiddenError();
        }
        const customer = await this.customerService.findOneByUserId(ctx, ctx.activeUserId);
        if (!customer) {
            throw new ForbiddenError();
        }
        return customer;
    }
}
