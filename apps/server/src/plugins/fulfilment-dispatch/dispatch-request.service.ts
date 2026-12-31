import { Injectable } from '@nestjs/common';
import { Fulfillment, ID, Order, RequestContext, TransactionalConnection } from '@vendure/core';
import { randomUUID } from 'node:crypto';

import { CURRENT_DISPATCH_ATTEMPT, LOCAL_HUB_PROVIDER } from './constants';
import { DispatchEligibilityService } from './dispatch-eligibility.service';
import { cancelIfQueued, claimIfQueued } from './dispatch-request.repository';
import { DispatchRequest } from './entities/dispatch-request.entity';
import { ELIGIBILITY_MESSAGES } from './eligibility/eligibility';

/** Shown to a person who cancels a Fulfillment whose request a worker is sending right now. */
export const CANCEL_WHILE_SENDING_REFUSED =
    'This delivery is being sent to the provider right now. Wait for it to be confirmed, then request cancellation.';

/** Shown when a `local-hub` Fulfillment has no dispatch record. It fails closed: nothing is cancelled on a guess. */
export const CANCEL_WITHOUT_RECORD_REFUSED =
    'This delivery has no dispatch record, so it cannot be cancelled manually. Contact support.';

/**
 * Owns the `DispatchRequest` rows (PR C2a). It creates them atomically with the Fulfillment and decides the
 * cancel-versus-send race. It never calls a provider and never enqueues a job; both arrive with the worker (PR C2b).
 */
@Injectable()
export class DispatchRequestService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly eligibility: DispatchEligibilityService,
    ) {}

    /**
     * Creates the request row inside the transaction that is creating the Fulfillment. The decision is made again
     * here, from the same transaction's data, and a refusal **throws**: a thrown error rolls the whole mutation
     * back, so a Fulfillment can never exist without its request row. The guard in `createFulfillment` has just
     * accepted the same facts, so this refuses only if something changed in between.
     */
    async createForFulfillment(ctx: RequestContext, fulfillment: Fulfillment, orders: Order[]): Promise<DispatchRequest> {
        const existing = await this.connection.getRepository(ctx, DispatchRequest).findOne({ where: { fulfillmentId: fulfillment.id, attempt: CURRENT_DISPATCH_ATTEMPT } });
        if (existing) return existing;

        const withLines = await this.connection
            .getRepository(ctx, Fulfillment)
            .findOne({ where: { id: fulfillment.id }, relations: { lines: true } });
        const itemCount = (withLines?.lines ?? []).reduce((n, l) => n + l.quantity, 0);

        const result = await this.eligibility.evaluate(ctx, orders, itemCount);
        if (!result.ok) {
            throw new Error(ELIGIBILITY_MESSAGES[result.reason]);
        }
        return this.connection.getRepository(ctx, DispatchRequest).save(
            new DispatchRequest({
                dispatchRequestId: `dr_${randomUUID()}`,
                fulfillmentId: fulfillment.id,
                attempt: CURRENT_DISPATCH_ATTEMPT,
                channelId: ctx.channelId,
                orderId: result.orderId,
                provider: LOCAL_HUB_PROVIDER,
                state: 'QUEUED',
                sendAttempts: 0,
                lockedUntil: null,
                providerReference: null,
                lastErrorCode: null,
                zoneCode: result.zone.zoneCode,
                maxDistanceKm: result.effectiveMaxDistanceKm,
                distanceMetres: result.distanceMetres,
                acceptanceWindowMinutes: result.zone.acceptanceWindowMinutes,
                maxDeliveryAttempts: result.zone.maxDeliveryAttempts,
                pincodeAllowlist: [...result.zone.pincodeAllowlist].sort(),
            }),
        );
    }

    /**
     * A person cancels a `QUEUED` Fulfillment: `true` to allow, or the reason to refuse. Runs inside the cancel
     * transaction, so the row change commits or rolls back with the Fulfillment's.
     */
    async cancelQueuedForPerson(ctx: RequestContext, fulfillmentId: ID): Promise<true | string> {
        const manager = this.connection.getRepository(ctx, DispatchRequest).manager;
        const outcome = await cancelIfQueued(manager, fulfillmentId, CURRENT_DISPATCH_ATTEMPT);
        switch (outcome) {
            case 'CANCELLED':
                return true;
            case 'NOT_QUEUED':
                return CANCEL_WHILE_SENDING_REFUSED;
            case 'MISSING':
                return CANCEL_WITHOUT_RECORD_REFUSED;
        }
    }

    /** The worker's claim (used by PR C2b; here so the exclusion is proved against the real SQL). */
    async claimForSending(ctx: RequestContext, dispatchRequestId: string, lockedUntil: Date): Promise<boolean> {
        return claimIfQueued(this.connection.getRepository(ctx, DispatchRequest).manager, dispatchRequestId, lockedUntil);
    }

    async findByFulfillment(ctx: RequestContext, fulfillmentId: ID): Promise<DispatchRequest | null> {
        return this.connection.getRepository(ctx, DispatchRequest).findOne({ where: { fulfillmentId, attempt: CURRENT_DISPATCH_ATTEMPT } });
    }
}
