import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Channel, ID } from '@vendure/core';

/**
 * The seller Channel of a listing: the one non-default Channel of the Product that has a Seller.
 * Returns `undefined` when there is none or more than one, so eligibility fails closed instead of
 * guessing (ADR-004: the Channel is derived on the server, never from client input).
 */
export function resolveSellerChannelId(channels: Pick<Channel, 'id' | 'code' | 'sellerId'>[]): ID | undefined {
    const sellerChannels = channels.filter(
        channel => channel.code !== DEFAULT_CHANNEL_CODE && channel.sellerId != null,
    );
    return sellerChannels.length === 1 ? sellerChannels[0].id : undefined;
}
