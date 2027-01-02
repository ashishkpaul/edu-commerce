/**
 * The seam through which `FulfilmentDispatchPlugin` asks "is this Channel a seller's Channel?" without importing
 * `SellerMarketplacePlugin` (ADR-020 section 3; an architecture spec forbids that import in both directions).
 *
 * `SellerMarketplacePlugin` provides an implementation under `SELLER_CHANNEL_READER`; the dispatch plugin looks it up
 * by this token. Dependency-free on purpose (see `index.ts`): plain types only, no framework import.
 */
export const SELLER_CHANNEL_READER = Symbol('fulfilment-contracts.seller-channel-reader');

export interface SellerChannelReader {
    /**
     * `true` only when `channelId` is the Channel of a seller (never the default Channel). `false` for an unknown
     * Channel, so the caller fails closed and answers an unknown Channel and a non-seller Channel identically.
     *
     * @param ctx the active request context (typed `unknown` to stay framework-free); an implementation casts it.
     */
    isSellerChannel(ctx: unknown, channelId: string | number): Promise<boolean>;
}
