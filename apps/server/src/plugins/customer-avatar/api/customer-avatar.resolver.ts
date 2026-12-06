import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Asset } from '@vendure/core';
import {
    Allow,
    AssetService,
    ChannelService,
    Ctx,
    CustomerService,
    isGraphQlErrorResult,
    Permission,
    RequestContext,
    Transaction,
} from '@vendure/core';
import type { MutationSetCustomerAvatarArgs } from '../../../gql-generated.js';

/**
 * Resolver for the `setCustomerAvatar` Shop API mutation.
 *
 * ⚠️ Designed for the **customer-facing storefront flow**. An authenticated
 * customer uploads an image file, which is stored as a new `Asset` and linked
 * to their customer record via the `avatar` custom field.
 *
 * The uploaded asset is assigned to **all channels** so it is globally
 * accessible across the marketplace, not just the channel where it was uploaded.
 * Uses the batch `channelService.assignToChannels` method for efficiency.
 *
 * This is **not** an Admin Dashboard upload flow. In the Dashboard, the `avatar`
 * relation field shows a selector of existing Asset IDs; administrators upload
 * assets separately via the Assets section.
 */
@Resolver()
export class CustomerAvatarResolver {
    constructor(
        private assetService: AssetService,
        private customerService: CustomerService,
        private channelService: ChannelService,
    ) {}

    @Transaction()
    @Mutation()
    @Allow(Permission.Authenticated)
    async setCustomerAvatar(
        @Ctx() ctx: RequestContext,
        @Args() args: MutationSetCustomerAvatarArgs,
    ): Promise<Asset | undefined> {
        const userId = ctx.activeUserId;
        if (!userId) {
            return;
        }
        const customer = await this.customerService.findOneByUserId(ctx, userId);
        if (!customer) {
            return;
        }
        // Create an Asset from the uploaded file
        const asset = await this.assetService.create(ctx, {
            file: args.file,
            tags: ['avatar'],
        });
        // Check to make sure there was no error when
        // creating the Asset
        if (isGraphQlErrorResult(asset)) {
            // MimeTypeError
            throw asset;
        }

        // Assign the avatar asset to all channels so it is globally accessible
        // across the marketplace, not just the channel where it was uploaded.
        // Uses the batch assignToChannels method for a single DB operation.
        const allChannels = await this.channelService.findAll(ctx);
        const allChannelIds = allChannels.items.map(c => c.id);
        if (allChannelIds.length > 0) {
            await this.channelService.assignToChannels(
                ctx,
                Asset,
                asset.id,
                allChannelIds,
            );
        }

        // Asset created correctly, so assign it as the
        // avatar of the current Customer
        await this.customerService.update(ctx, {
            id: customer.id,
            customFields: {
                avatarId: asset.id,
            },
        });

        return asset;
    }
}