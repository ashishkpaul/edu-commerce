import { Injectable } from '@nestjs/common';
import { ID, RequestContext, TransactionalConnection } from '@vendure/core';

import {
    ProductReviewAudit,
    ReviewAuditAction,
    ReviewAuditActor,
} from '../../entities/product-review-audit.entity';
import { ReviewState } from '../review.types';

export interface ReviewAuditInput {
    reviewId: ID;
    channelId: ID;
    action: ReviewAuditAction;
    actorType: ReviewAuditActor;
    actorId?: ID | null;
    fromState?: ReviewState | null;
    toState?: ReviewState | null;
    note?: string | null;
}

/**
 * Writes the append-only audit trail. With a `ctx` it joins the caller's transaction, so it commits or
 * rolls back with the change. With `null` (the Customer-deleted cleanup, which runs after the
 * original transaction committed) it uses the plain connection.
 */
@Injectable()
export class ReviewAuditService {
    constructor(private readonly connection: TransactionalConnection) {}

    async record(ctx: RequestContext | null, input: ReviewAuditInput): Promise<void> {
        const repository = ctx
            ? this.connection.getRepository(ctx, ProductReviewAudit)
            : this.connection.getRepository(ProductReviewAudit);
        await repository.save(
            new ProductReviewAudit({
                reviewId: input.reviewId,
                channelId: input.channelId,
                action: input.action,
                actorType: input.actorType,
                actorId: input.actorId ?? null,
                fromState: input.fromState ?? null,
                toState: input.toState ?? null,
                note: input.note ?? null,
            }),
        );
    }
}
