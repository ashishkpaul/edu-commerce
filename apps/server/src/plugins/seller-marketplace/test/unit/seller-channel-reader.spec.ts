import { describe, expect, it } from 'vitest';

import { SellerChannelReaderService } from '../../logistics/seller-channel-reader.service';

function readerFor(channel: { code: string; sellerId: number | null } | null) {
  const connection = {
    getRepository: () => ({ findOne: async () => channel }),
  };
  return new SellerChannelReaderService(connection as never);
}

describe('SellerChannelReaderService (the SELLER_CHANNEL_READER seam)', () => {
  it('is true for a seller Channel', async () => {
    expect(await readerFor({ code: 'shop-a', sellerId: 4 }).isSellerChannel({}, 9)).toBe(true);
  });
  it('is false for the default Channel, a Channel without a seller, and an unknown Channel', async () => {
    expect(await readerFor({ code: '__default_channel__', sellerId: 4 }).isSellerChannel({}, 1)).toBe(false);
    expect(await readerFor({ code: 'shop-b', sellerId: null }).isSellerChannel({}, 2)).toBe(false);
    expect(await readerFor(null).isSellerChannel({}, 3)).toBe(false);
  });
});
