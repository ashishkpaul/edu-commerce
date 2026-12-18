import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ID, Logger, RequestContext } from '@vendure/core';

import { SELLER_READINESS_PORT, SellerReadinessPort } from '../../../contracts/ports/seller-readiness.port';
import { loggerCtx } from '../constants';

/**
 * Asks the seller plugin whether a Channel's seller may use BBB (DEC-083), through the contract port and not an
 * import. The provider is looked up on first use; when it is missing (no seller plugin) or the lookup throws, the
 * answer is "no" and a warning is logged once: access fails closed.
 */
@Injectable()
export class BbbSellerGateService {
    private port?: SellerReadinessPort | null;
    private warned = false;

    constructor(private readonly moduleRef: ModuleRef) {}

    async canUseBbb(ctx: RequestContext, channelId: ID): Promise<boolean> {
        const port = this.resolvePort();
        if (!port) return false;
        try {
            return await port.canUseBbb(ctx, channelId);
        } catch (error) {
            Logger.warn(`Seller readiness check failed, denying BBB access: ${(error as Error).message}`, loggerCtx);
            return false;
        }
    }

    private resolvePort(): SellerReadinessPort | null {
        if (this.port !== undefined) return this.port;
        try {
            this.port = this.moduleRef.get<SellerReadinessPort>(SELLER_READINESS_PORT, { strict: false });
        } catch {
            this.port = null;
        }
        if (!this.port && !this.warned) {
            this.warned = true;
            Logger.warn('No seller readiness provider found: every BBB meeting start and join is denied.', loggerCtx);
        }
        return this.port;
    }
}
