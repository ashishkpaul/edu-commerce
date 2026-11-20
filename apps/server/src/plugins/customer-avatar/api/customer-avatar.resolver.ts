import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Asset, Channel } from '@vendure/common/lib/generated-types';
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

/**
 * Resolver for the `setCustomerAvatar` Shop API mutation.
 *
 * ⚠️ Designed for the **customer-facing storefront flow**. An authenticated
 * customer uploads an image file, which is stored as a new `Asset` and linked
 * to their customer record via the `avatar` custom field.
 *
 * The uploaded asset is assigned to **all channels** so it is globally
 * accessible across the marketplace, not just the channel where it was uploaded.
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
        @Args() args: { file: any },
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
        const allChannels = await this.channelService.findAll(ctx);
        for (const channel of allChannels.items) {
            await this.assetService.assignToChannel(ctx, {
                assetIds: [asset.id],
                channelId: channel.id,
            });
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