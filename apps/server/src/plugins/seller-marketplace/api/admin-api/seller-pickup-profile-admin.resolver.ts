import { Args, Mutation, Query, Resolver } from "@nestjs/graphql";
import { Allow, Ctx, ID, RequestContext } from "@vendure/core";

import { SellerPickupProfile } from "../../entities/seller-pickup-profile.entity";
import {
  PickupCoordinatesInput,
  PickupProfileInput,
} from "../../logistics/pickup-profile.validation";
import { SellerPickupProfileService } from "../../logistics/seller-pickup-profile.service";
import {
  manageSellerPickupProfilePermission,
  manageSellerVerificationPermission,
} from "../../permissions";

function toView(profile: SellerPickupProfile | null) {
  if (!profile) {
    return null;
  }
  return {
    ...profile,
    hasPickupPoint: profile.latitude != null && profile.longitude != null,
  };
}

/**
 * Admin API only. Pickup contact and address are never exposed on the Shop API (ADR-017 §3).
 * The seller operates on their own Channel; the Seller is derived from the active Channel,
 * never from client input, so a seller cannot address another seller's profile.
 */
@Resolver()
export class SellerPickupProfileAdminResolver {
  constructor(
    private readonly pickupProfileService: SellerPickupProfileService,
  ) {}

  @Query()
  @Allow(manageSellerPickupProfilePermission.Permission)
  async mySellerPickupProfile(@Ctx() ctx: RequestContext) {
    const seller =
      await this.pickupProfileService.resolveSellerForActiveChannel(ctx);
    return toView(await this.pickupProfileService.getForSeller(ctx, seller.id));
  }

  /** Portal operations view (for example before enabling a dispatch lane). */
  @Query()
  @Allow(manageSellerVerificationPermission.Permission)
  async sellerPickupProfile(
    @Ctx() ctx: RequestContext,
    @Args("sellerId") sellerId: ID,
  ) {
    return toView(await this.pickupProfileService.getForSeller(ctx, sellerId));
  }

  @Mutation()
  @Allow(manageSellerPickupProfilePermission.Permission)
  async upsertMySellerPickupProfile(
    @Ctx() ctx: RequestContext,
    @Args("input") input: PickupProfileInput,
  ) {
    const seller =
      await this.pickupProfileService.resolveSellerForActiveChannel(ctx);
    return toView(
      await this.pickupProfileService.upsertForSeller(ctx, seller.id, input),
    );
  }

  @Mutation()
  @Allow(manageSellerPickupProfilePermission.Permission)
  async setMySellerPickupCoordinates(
    @Ctx() ctx: RequestContext,
    @Args("input") input: PickupCoordinatesInput,
  ) {
    const seller =
      await this.pickupProfileService.resolveSellerForActiveChannel(ctx);
    return toView(
      await this.pickupProfileService.setCoordinates(ctx, seller.id, input),
    );
  }
}
