import { Injectable } from "@nestjs/common";
import {
  RequestContext,
  Seller,
  TransactionalConnection,
} from "@vendure/core";

import {
  PickupPointReader,
  PickupPointView,
} from "../../fulfilment-contracts";
import { SellerStatus } from "../catalogue/service-classification";
import { SellerPickupProfile } from "../entities/seller-pickup-profile.entity";

const BLOCKED_STATUSES = new Set<string>([
  SellerStatus.SUSPENDED,
  SellerStatus.REJECTED,
]);

/**
 * Gives the dispatch plugin a seller's pickup point through the dependency-free
 * `PICKUP_POINT_READER` seam in `fulfilment-contracts` (ADR-020 §3), so neither plugin imports the other.
 *
 * Read-only. It returns a usable pickup point or `null`; `null` means "not usable" (no profile, no captured
 * coordinates, or a seller who is suspended or rejected) and the dispatch guard then fails closed. The view holds
 * the seller's contact and address, so callers must never log it.
 */
@Injectable()
export class SellerPickupPointReader implements PickupPointReader {
  constructor(private readonly connection: TransactionalConnection) {}

  async readPickupPoint(
    ctx: unknown,
    channelId: string | number,
  ): Promise<PickupPointView | null> {
    const requestCtx = ctx as RequestContext;
    const profile = await this.connection
      .getRepository(requestCtx, SellerPickupProfile)
      .findOne({ where: { channelId } });
    if (!profile) return null;
    if (profile.latitude == null || profile.longitude == null) return null;

    const seller = await this.connection
      .getRepository(requestCtx, Seller)
      .findOne({ where: { id: profile.sellerId } });
    const status = seller?.customFields?.status;
    if (!seller || (status && BLOCKED_STATUSES.has(status))) return null;

    const addressLines = [
      profile.addressLine1,
      profile.addressLine2,
      profile.landmark,
      profile.city,
    ]
      .map((line) => (line ?? "").trim())
      .filter((line) => line.length > 0);

    return {
      name: profile.contactName,
      phone: profile.contactPhone,
      addressLines,
      pincode: profile.postalCode,
      latitude: profile.latitude,
      longitude: profile.longitude,
    };
  }
}
