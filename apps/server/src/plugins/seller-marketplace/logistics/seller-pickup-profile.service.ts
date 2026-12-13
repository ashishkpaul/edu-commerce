import { Injectable, Optional } from "@nestjs/common";
import { DEFAULT_CHANNEL_CODE } from "@vendure/common/lib/shared-constants";
import {
  AdministratorService,
  Channel,
  EntityNotFoundError,
  ID,
  idsAreEqual,
  RequestContext,
  Seller,
  StockLocation,
  TransactionalConnection,
  UserInputError,
} from "@vendure/core";

import { SellerStatus } from "../catalogue/service-classification";
import { SellerLifecycleAudit } from "../entities/seller-lifecycle-audit.entity";
import { SellerPickupProfile } from "../entities/seller-pickup-profile.entity";
import {
  PICKUP_ADDRESS_FIELDS,
  PickupCoordinatesInput,
  PickupProfileInput,
  validatePickupCoordinates,
  validatePickupProfileInput,
} from "./pickup-profile.validation";

const BLOCKED_STATUSES = new Set<string>([
  SellerStatus.SUSPENDED,
  SellerStatus.REJECTED,
]);

/**
 * Owns the seller pickup profile (ADR-017 §3, ADR-020 §2).
 *
 * Invariants:
 *  - one profile per Seller, linked to that Seller's single provisioned StockLocation;
 *  - `Seller.customFields.shipFromPostalCode` is always derived from `postalCode`
 *    (set in the same transaction), and `shippingConfiguredAt` is stamped on first save;
 *  - changing any address field clears captured coordinates (ADR-017 §8.4);
 *  - audit rows list changed field NAMES only, never values, and logs never carry PII.
 */
@Injectable()
export class SellerPickupProfileService {
  constructor(
    private readonly connection: TransactionalConnection,
    @Optional() private readonly administratorService?: AdministratorService,
  ) {}

  /** The Seller that owns the active seller Channel. Throws when the active Channel is not a seller Channel. */
  async resolveSellerForActiveChannel(ctx: RequestContext): Promise<Seller> {
    // Vendure assigns a "Default Seller" to the Default Channel, so a sellerId alone does not
    // prove this is a marketplace seller's shop.
    const sellerId =
      ctx.channel?.code === DEFAULT_CHANNEL_CODE ? undefined : ctx.channel?.sellerId;
    if (sellerId == null) {
      throw new UserInputError(
        "Switch to your seller Channel to manage the pickup profile.",
      );
    }
    return this.getSellerOrThrow(ctx, sellerId);
  }

  async getForSeller(
    ctx: RequestContext,
    sellerId: ID,
  ): Promise<SellerPickupProfile | null> {
    return this.connection
      .getRepository(ctx, SellerPickupProfile)
      .findOne({ where: { sellerId } });
  }

  async upsertForSeller(
    ctx: RequestContext,
    sellerId: ID,
    input: PickupProfileInput,
  ): Promise<SellerPickupProfile> {
    const fields = validatePickupProfileInput(input);

    return this.connection.withTransaction(ctx, async (txCtx) => {
      const seller = await this.getSellerOrThrow(txCtx, sellerId);
      this.assertEditable(seller);
      const channel = await this.getChannelOrThrow(txCtx, seller.id);
      const stockLocationId = await this.resolveStockLocationId(
        txCtx,
        channel.id,
      );

      const repo = this.connection.getRepository(txCtx, SellerPickupProfile);
      const existing = await repo.findOne({ where: { sellerId: seller.id } });

      let profile: SellerPickupProfile;
      const changedFields: string[] = [];

      if (!existing) {
        profile = new SellerPickupProfile({
          sellerId: seller.id,
          channelId: channel.id,
          stockLocationId,
          ...fields,
          latitude: null,
          longitude: null,
          coordinateSource: null,
          coordinateAccuracyM: null,
          coordinatesCapturedAt: null,
        });
        changedFields.push("created");
      } else {
        profile = existing;
        for (const key of Object.keys(fields) as Array<keyof typeof fields>) {
          if (profile[key] !== fields[key]) {
            changedFields.push(key);
            (profile as any)[key] = fields[key];
          }
        }
        if (!idsAreEqual(profile.stockLocationId, stockLocationId)) {
          changedFields.push("stockLocationId");
          profile.stockLocationId = stockLocationId;
        }
        profile.channelId = channel.id;
        if (
          changedFields.some((f) =>
            (PICKUP_ADDRESS_FIELDS as readonly string[]).includes(f),
          )
        ) {
          this.clearCoordinates(profile);
          changedFields.push("coordinatesCleared");
        }
      }

      const saved = await repo.save(profile);
      await this.syncSellerDerivedFields(txCtx, seller, saved.postalCode);
      if (changedFields.length > 0) {
        await this.writeAudit(
          txCtx,
          seller,
          channel.id,
          "Updated seller pickup profile",
          {
            changedFields,
          },
        );
      }
      return saved;
    });
  }

  async setCoordinates(
    ctx: RequestContext,
    sellerId: ID,
    input: PickupCoordinatesInput,
  ): Promise<SellerPickupProfile> {
    const coords = validatePickupCoordinates(input);
    return this.connection.withTransaction(ctx, async (txCtx) => {
      const seller = await this.getSellerOrThrow(txCtx, sellerId);
      this.assertEditable(seller);
      const repo = this.connection.getRepository(txCtx, SellerPickupProfile);
      const profile = await repo.findOne({ where: { sellerId: seller.id } });
      if (!profile) {
        throw new UserInputError(
          "Save the pickup address before capturing the pickup point.",
        );
      }
      profile.latitude = coords.latitude;
      profile.longitude = coords.longitude;
      profile.coordinateAccuracyM = coords.accuracyM;
      profile.coordinateSource = "SELLER_GPS";
      profile.coordinatesCapturedAt = new Date();
      const saved = await repo.save(profile);
      await this.writeAudit(
        txCtx,
        seller,
        profile.channelId,
        "Captured seller pickup point",
        {
          changedFields: ["coordinates"],
        },
      );
      return saved;
    });
  }

  /** True when a complete profile exists. Coordinates are optional here; dispatch lanes check them separately. */
  isComplete(profile: SellerPickupProfile | null | undefined): boolean {
    return Boolean(
      profile &&
      profile.contactName &&
      profile.contactPhone &&
      profile.addressLine1 &&
      profile.city &&
      profile.district &&
      profile.stateCode &&
      profile.postalCode &&
      profile.stockLocationId != null,
    );
  }

  /**
   * The seller Channel's StockLocation. 1.x guarantees exactly one (ADR-008 §5). More than one is the
   * "second shop" case, which has an open gate (ADR-017 §3); refuse instead of guessing which one ships.
   */
  private async resolveStockLocationId(
    ctx: RequestContext,
    channelId: ID,
  ): Promise<ID> {
    const locations = await this.connection
      .getRepository(ctx, StockLocation)
      .find({ where: { channels: { id: channelId } } as any });
    if (locations.length === 0) {
      throw new UserInputError(
        "This seller Channel has no stock location yet. Contact marketplace support.",
      );
    }
    if (locations.length > 1) {
      throw new UserInputError(
        "This seller Channel has more than one stock location; multi-shop pickup is not supported yet.",
      );
    }
    return locations[0].id;
  }

  private async syncSellerDerivedFields(
    ctx: RequestContext,
    seller: Seller,
    postalCode: string,
  ): Promise<void> {
    const cf = seller.customFields ?? {};
    const next = {
      ...cf,
      shipFromPostalCode: postalCode,
      shippingConfiguredAt: cf.shippingConfiguredAt ?? new Date(),
    };
    await this.connection
      .getRepository(ctx, Seller)
      .update({ id: seller.id }, { customFields: next } as any);
    seller.customFields = next;
  }

  private clearCoordinates(profile: SellerPickupProfile): void {
    profile.latitude = null;
    profile.longitude = null;
    profile.coordinateSource = null;
    profile.coordinateAccuracyM = null;
    profile.coordinatesCapturedAt = null;
  }

  private assertEditable(seller: Seller): void {
    const status = seller.customFields?.status;
    if (status && BLOCKED_STATUSES.has(status)) {
      throw new UserInputError(
        "The pickup profile cannot be changed while the seller is suspended or rejected.",
      );
    }
  }

  private async getSellerOrThrow(
    ctx: RequestContext,
    sellerId: ID,
  ): Promise<Seller> {
    const seller = await this.connection
      .getRepository(ctx, Seller)
      .findOne({ where: { id: sellerId } });
    if (!seller) {
      throw new EntityNotFoundError("Seller", sellerId);
    }
    return seller;
  }

  private async getChannelOrThrow(
    ctx: RequestContext,
    sellerId: ID,
  ): Promise<Channel> {
    const channel = await this.connection
      .getRepository(ctx, Channel)
      .findOne({ where: { sellerId } });
    if (!channel || channel.code === DEFAULT_CHANNEL_CODE) {
      throw new UserInputError("Seller does not have an assigned Channel.");
    }
    return channel;
  }

  private async writeAudit(
    ctx: RequestContext,
    seller: Seller,
    channelId: ID,
    reason: string,
    metadata: { changedFields: string[] },
  ): Promise<void> {
    const actor = this.administratorService
      ? await this.administratorService.resolveActorAdministrator(ctx)
      : undefined;
    const status = (seller.customFields?.status ??
      SellerStatus.ACTIVE) as SellerStatus;
    await this.connection.getRepository(ctx, SellerLifecycleAudit).save(
      new SellerLifecycleAudit({
        sellerId: seller.id,
        channelId,
        actorAdministratorId: actor?.id ?? null,
        actorType: "SELLER",
        previousStatus: status,
        newStatus: status,
        reason,
        metadata,
      }),
    );
  }
}
