/**
 * The seam through which `FulfilmentDispatchPlugin` reads a seller's pickup point without importing
 * `SellerMarketplacePlugin` (ADR-020 section 3; an architecture spec forbids that import in both directions).
 *
 * `SellerMarketplacePlugin` provides an implementation under `PICKUP_POINT_READER`; the dispatch plugin looks it up
 * by this token. Dependency-free on purpose (see `index.ts`): plain types only, no framework import.
 *
 * The view is a plain copy of what dispatch may use. It carries personal data (contact name, phone, address), so a
 * caller must never log it or put it in an error message.
 */
export const PICKUP_POINT_READER = Symbol('fulfilment-contracts.pickup-point-reader');

export interface PickupPointView {
    /** Contact name shown to the rider. */
    name: string;
    /** E.164 phone number. */
    phone: string;
    /** One to five non-empty address lines. */
    addressLines: string[];
    /** Six-digit pincode. */
    pincode: string;
    latitude: number;
    longitude: number;
}

export interface PickupPointReader {
    /**
     * The usable pickup point of the seller that owns `channelId`, or `null` when there is none: no profile, an
     * incomplete one, no captured coordinates, or a seller who may not trade. `null` always means "not usable",
     * never "unknown", so the caller fails closed.
     *
     * @param ctx the active request context (typed `unknown` to stay framework-free); an implementation reads
     *            through it so the read joins the caller's transaction.
     */
    readPickupPoint(ctx: unknown, channelId: string | number): Promise<PickupPointView | null>;
}
