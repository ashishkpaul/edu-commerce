import {
    Channel,
    Customer,
    CustomerChannelAssignmentStrategy,
    RequestContext,
} from '@vendure/core';

/**
 * CustomerChannelAssignmentStrategy for marketplace scenarios.
 *
 * Controls whether an authenticated customer is automatically assigned to
 * a channel when they make a request. By default, Vendure auto-assigns
 * customers to whichever channel they authenticate against.
 *
 * In a multi-tenant marketplace, customers should be able to access
 * virtual products (meetings, courses) from any tenant channel without
 * creating separate accounts. This strategy allows auto-assignment to
 * any channel the customer interacts with.
 *
 * You can tighten this by checking whether the customer has an existing
 * order or entitlement in the channel before returning true.
 */
export class MarketplaceChannelAssignmentStrategy implements CustomerChannelAssignmentStrategy {
    async canAssignCustomerToChannel(
        ctx: RequestContext,
        customer: Customer,
        channelId: string,
    ): Promise<boolean> {
        // Allow the customer to be assigned to any channel they interact with.
        // This enables a single customer account to access virtual products
        // (BigBlueButton meetings, online courses) across all tenant channels.
        return true;

        // Optional: Restrict auto-assignment to channels where the customer
        // already has an order or entitlement.
        // Example:
        // const channel = await ctx.activeChannelId === channelId;
        // return channelId === 'some-specific-channel-id';
    }
}