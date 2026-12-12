import { DeepPartial, ID, VendureEntity } from "@vendure/core";
import { Column, Entity, Index } from "typeorm";

export type PickupCoordinateSource = "SELLER_GPS" | "GEOCODED";

/**
 * Validated pickup address and contact for a seller's shop (ADR-017 §3).
 *
 * The seller's shop is the warehouse (DEC-065): `stockLocationId` points at the
 * StockLocation provisioned for the seller Channel (ADR-008 §5), so the pickup
 * address is always where stock is allocated and sold from. One profile per Seller
 * in 1.x, enforced by the unique indexes below.
 *
 * `postalCode` is the single ship-from pincode: the service derives the Seller custom
 * field `shipFromPostalCode` from it, so the two can never disagree.
 *
 * Personal data: contact phone and address are never exposed through the Shop API and
 * never written to logs or error messages (ADR-017 §3 "Minimisation").
 */
@Entity("seller_pickup_profile")
export class SellerPickupProfile extends VendureEntity {
  constructor(input?: DeepPartial<SellerPickupProfile>) {
    super(input);
  }

  @Index("UQ_seller_pickup_profile_seller", { unique: true })
  @Column({ type: "int" })
  sellerId: ID;

  @Index("IDX_seller_pickup_profile_channel")
  @Column({ type: "int" })
  channelId: ID;

  @Index("UQ_seller_pickup_profile_stock_location", { unique: true })
  @Column({ type: "int" })
  stockLocationId: ID;

  @Column({ type: "varchar", length: 120 })
  contactName: string;

  @Column({ type: "varchar", length: 20 })
  contactPhone: string;

  @Column({ type: "varchar", length: 200 })
  addressLine1: string;

  @Column({ type: "varchar", length: 200, nullable: true })
  addressLine2: string | null;

  @Column({ type: "varchar", length: 200, nullable: true })
  landmark: string | null;

  @Column({ type: "varchar", length: 100 })
  city: string;

  @Column({ type: "varchar", length: 100 })
  district: string;

  @Column({ type: "varchar", length: 3 })
  stateCode: string;

  @Index("IDX_seller_pickup_profile_postal_code")
  @Column({ type: "varchar", length: 6 })
  postalCode: string;

  /** Captured once via the seller's own device (ADR-017 §8.4); never used for search. */
  @Column({ type: "double precision", nullable: true })
  latitude: number | null;

  @Column({ type: "double precision", nullable: true })
  longitude: number | null;

  @Column({ type: "varchar", length: 16, nullable: true })
  coordinateSource: PickupCoordinateSource | null;

  @Column({ type: "double precision", nullable: true })
  coordinateAccuracyM: number | null;

  @Column({ type: Date, nullable: true })
  coordinatesCapturedAt: Date | null;
}
