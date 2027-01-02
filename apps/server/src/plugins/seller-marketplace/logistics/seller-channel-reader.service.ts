import { Injectable } from "@nestjs/common";
import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import { Channel, RequestContext, TransactionalConnection } from "@vendure/core";

import { SellerChannelReader } from "../../fulfilment-contracts";

/**
 * Tells the dispatch plugin whether a Channel belongs to a seller, through the dependency-free
 * `SELLER_CHANNEL_READER` seam in `fulfilment-contracts` (ADR-020 §3), so neither plugin imports the other.
 * Read-only. An unknown Channel, the default Channel and a Channel with no seller all answer `false`.
 */
@Injectable()
export class SellerChannelReaderService implements SellerChannelReader {
  constructor(private readonly connection: TransactionalConnection) {}

  async isSellerChannel(ctx: unknown, channelId: string | number): Promise<boolean> {
    const channel = await this.connection
      .getRepository(ctx as RequestContext, Channel)
      .findOne({ where: { id: channelId } });
    return !!channel && channel.code !== DEFAULT_CHANNEL_CODE && channel.sellerId != null;
  }
}
