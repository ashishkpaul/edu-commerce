import { Injectable } from '@nestjs/common';
import { ID, RequestContext, TransactionalConnection } from '@vendure/core';

import { DispatchAuditEntry } from './entities/dispatch-audit-entry.entity';
import { DispatchSellerEnrolment } from './entities/dispatch-seller-enrolment.entity';

export type EnrolmentAction = 'OPTED_IN' | 'APPROVED' | 'SUSPENDED' | 'REINSTATED';

/**
 * A seller Channel's standing in the dispatch pilot (ADR-017 section 8 item 2). Service level only: **no API,
 * resolver or Dashboard calls it yet** (the seller and operator surfaces are a later, separately approved PR), so
 * nothing can enrol a seller in production. Every change writes a `DispatchAuditEntry` in the same transaction;
 * repeating a change that is already in force changes nothing and writes nothing.
 */
@Injectable()
export class DispatchEnrolmentService {
    constructor(private readonly connection: TransactionalConnection) {}

    optIn(ctx: RequestContext, channelId: ID, reason?: string) {
        return this.change(ctx, channelId, 'OPTED_IN', reason);
    }
    approve(ctx: RequestContext, channelId: ID, reason?: string) {
        return this.change(ctx, channelId, 'APPROVED', reason);
    }
    suspend(ctx: RequestContext, channelId: ID, reason?: string) {
        return this.change(ctx, channelId, 'SUSPENDED', reason);
    }
    reinstate(ctx: RequestContext, channelId: ID, reason?: string) {
        return this.change(ctx, channelId, 'REINSTATED', reason);
    }

    private async change(ctx: RequestContext, channelId: ID, action: EnrolmentAction, reason?: string): Promise<DispatchSellerEnrolment> {
        return this.connection.withTransaction(ctx, async txCtx => {
            const repo = this.connection.getRepository(txCtx, DispatchSellerEnrolment);
            let row = await repo.findOne({ where: { channelId } });
            if (!row) {
                row = new DispatchSellerEnrolment({
                    channelId,
                    optedInAt: null,
                    optedInByUserId: null,
                    approvedAt: null,
                    approvedByUserId: null,
                    suspendedAt: null,
                    suspendedByUserId: null,
                });
            }
            const actor = txCtx.activeUserId ?? null;
            const now = new Date();
            const before = describe(row);
            switch (action) {
                case 'OPTED_IN':
                    if (row.optedInAt) return row;
                    row.optedInAt = now;
                    row.optedInByUserId = actor;
                    break;
                case 'APPROVED':
                    if (row.approvedAt) return row;
                    row.approvedAt = now;
                    row.approvedByUserId = actor;
                    break;
                case 'SUSPENDED':
                    if (row.suspendedAt) return row;
                    row.suspendedAt = now;
                    row.suspendedByUserId = actor;
                    break;
                case 'REINSTATED':
                    if (!row.suspendedAt) return row;
                    row.suspendedAt = null;
                    row.suspendedByUserId = null;
                    break;
            }
            const saved = await repo.save(row);
            await this.connection.getRepository(txCtx, DispatchAuditEntry).save(
                new DispatchAuditEntry({
                    channelId,
                    subject: 'ENROLMENT',
                    action,
                    actorUserId: actor,
                    previousValue: before,
                    newValue: describe(saved),
                    reason: reason ? reason.slice(0, 500) : null,
                }),
            );
            return saved;
        });
    }
}

/** A compact status word for the audit trail. Never a name or a free-text value. */
function describe(row: DispatchSellerEnrolment): string {
    if (row.suspendedAt) return 'SUSPENDED';
    if (row.optedInAt && row.approvedAt) return 'ACTIVE';
    if (row.optedInAt) return 'OPTED_IN';
    if (row.approvedAt) return 'APPROVED_ONLY';
    return 'NONE';
}
