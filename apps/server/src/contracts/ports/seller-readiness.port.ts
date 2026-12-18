import type { ID, RequestContext } from '@vendure/core';

/**
 * Lets another plugin ask whether a seller Channel may use a seller capability right now, without importing
 * `SellerMarketplacePlugin` (PLUGIN-ROADMAP section 3.1, DEC-083).
 *
 * `SellerMarketplacePlugin` provides it under `SELLER_READINESS_PORT`; a consumer resolves it lazily with
 * `ModuleRef.get(SELLER_READINESS_PORT, { strict: false })` and treats a missing provider as "no", so a
 * deployment without the seller plugin fails closed.
 */
export const SELLER_READINESS_PORT = Symbol('SELLER_READINESS_PORT');

export interface SellerReadinessPort {
    /**
     * True only when the Channel belongs to a seller that `SellerReadinessPolicy` allows to use BigBlueButton
     * (status `ACTIVE` and contact verified). A Channel without a seller, an unknown Channel and a suspended
     * seller all return false.
     */
    canUseBbb(ctx: RequestContext, channelId: ID): Promise<boolean>;
}
