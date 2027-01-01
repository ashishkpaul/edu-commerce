import { Injectable } from '@nestjs/common';
import { ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';

import { DispatchAuditEntry } from './entities/dispatch-audit-entry.entity';
import { DispatchSellerEnrolment } from './entities/dispatch-seller-enrolment.entity';

export type EnrolmentAction = 'OPTED_IN' | 'APPROVED' | 'SUSPENDED' | 'REINSTATED';

/**
 * A seller Channel's standing in the dispatch pilot (ADR-017 section 8 item 2). Called by the operator and seller
 * Admin API resolvers in `api/`. Every change writes a `DispatchAuditEntry` in the same transaction; repeating a
 * change that is already in force changes nothing and writes nothing. The first write for a Channel is safe under
 * concurrency (insert that ignores a concurrent insert, then a locked read).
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
            // First write for a Channel: create the row with an insert that ignores a concurrent insert of the same
            // Channel (INSERT ... ON CONFLICT DO NOTHING), then read it back with a row lock. A plain read-then-insert
            // lets two first-time calls both see "missing" and one fail on the unique index. A reinstate of a Channel
            // with no row changes nothing, so it creates nothing.
            if (action !== 'REINSTATED') {
                await repo
                    .createQueryBuilder()
                    .insert()
                    .into(DispatchSellerEnrolment)
                    .values({
                        channelId,
                        optedInAt: null,
                        optedInByUserId: null,
                        approvedAt: null,
                        approvedByUserId: null,
                        suspendedAt: null,
                        suspendedByUserId: null,
                    })
                    .orIgnore()
                    .execute();
            }
            let row = await repo.findOne({ where: { channelId }, lock: { mode: 'pessimistic_write' } });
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
                    // A pilot seller is listed only after the seller has opted in (ADR-017 section 8 item 2).
                    if (!row.optedInAt) throw new UserInputError('The seller has not opted in to dispatch.');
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
export function describe(row: Pick<DispatchSellerEnrolment, 'suspendedAt' | 'optedInAt' | 'approvedAt'>): string {
    if (row.suspendedAt) return 'SUSPENDED';
    if (row.optedInAt && row.approvedAt) return 'ACTIVE';
    if (row.optedInAt) return 'OPTED_IN';
    if (row.approvedAt) return 'APPROVED_ONLY';
    return 'NONE';
}
