import { Injectable } from '@nestjs/common';
import { ID, Logger, RequestContext, TransactionalConnection } from '@vendure/core';

import { ServiceSessionAttendanceContractPayload } from '../../../../contracts';
import { loggerCtx } from '../constants';
import { ReviewAttendanceEvidence } from '../entities/review-attendance-evidence.entity';

const MAX_REF_LENGTH = 100;

/**
 * Stores and reads attendance evidence for prepaid service reviews (ADR-004, DEC-076). It trusts nothing
 * in the payload beyond its shape: ownership and payment of the order line are checked again when the
 * evidence is used, in the eligibility strategy.
 */
@Injectable()
export class ReviewAttendanceService {
    constructor(private readonly connection: TransactionalConnection) {}

    /** Returns true when a new row was stored, false for a repeat of the same `attendanceId` or a malformed payload. */
    async record(payload: ServiceSessionAttendanceContractPayload): Promise<boolean> {
        if (!this.isWellFormed(payload)) {
            Logger.warn(
                `Ignored a malformed attendance record (attendanceId ${String(payload?.attendanceId)})`,
                loggerCtx,
            );
            return false;
        }
        const result = await this.connection.rawConnection
            .getRepository(ReviewAttendanceEvidence)
            .createQueryBuilder()
            .insert()
            .values({
                attendanceId: payload.attendanceId,
                customerId: payload.customerId,
                orderLineId: payload.orderLineId,
                productId: payload.productId,
                channelId: payload.channelId,
                sessionRef: payload.sessionRef,
                attendedSeconds: Math.floor(payload.attendedSeconds),
                occurredAt: new Date(payload.occurredAt),
            })
            .orIgnore()
            .execute();
        return (result.identifiers ?? []).some(identifier => identifier != null && Object.keys(identifier).length > 0);
    }

    /** Total seconds this Customer attended sessions of the order line. */
    async attendedSeconds(ctx: RequestContext, customerId: ID, orderLineId: ID): Promise<number> {
        const row = await this.connection
            .getRepository(ctx, ReviewAttendanceEvidence)
            .createQueryBuilder('evidence')
            .select('COALESCE(SUM(evidence.attendedSeconds), 0)', 'seconds')
            .where('evidence.orderLineId = :orderLineId', { orderLineId })
            .andWhere('evidence.customerId = :customerId', { customerId })
            .getRawOne<{ seconds: string | number }>();
        return Number(row?.seconds ?? 0);
    }

    /** Removes a deleted Customer's attendance rows. */
    async deleteForCustomer(customerId: ID): Promise<void> {
        await this.connection.rawConnection
            .getRepository(ReviewAttendanceEvidence)
            .delete({ customerId });
    }

    private isWellFormed(payload: ServiceSessionAttendanceContractPayload): boolean {
        const text = (value: unknown) =>
            typeof value === 'string' && value.length > 0 && value.length <= MAX_REF_LENGTH;
        const id = (value: unknown) => value != null && String(value).length > 0;
        const occurred = new Date(payload?.occurredAt);
        return (
            !!payload &&
            payload.version === 1 &&
            text(payload.attendanceId) &&
            text(payload.sessionRef) &&
            id(payload.customerId) &&
            id(payload.orderLineId) &&
            id(payload.productId) &&
            id(payload.channelId) &&
            Number.isFinite(payload.attendedSeconds) &&
            payload.attendedSeconds > 0 &&
            !Number.isNaN(occurred.getTime())
        );
    }
}
