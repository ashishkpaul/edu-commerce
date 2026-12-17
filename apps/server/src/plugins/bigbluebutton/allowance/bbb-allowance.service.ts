import { Injectable } from '@nestjs/common';
import { ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';

import { BbbAllowanceGrant } from '../entities/bbb-allowance-grant.entity';
import { BbbUsageAdjustment } from '../entities/bbb-usage-adjustment.entity';
import { BbbUsageKind, BbbUsageLedgerEntry } from '../entities/bbb-usage-ledger-entry.entity';
import { FreeRoomQuotaReader } from './free-room-quota.reader';
import { istDayKey, istMonthKey } from './ist-calendar';

export interface AllowanceStatus {
    dayKey: string;
    monthKey: string;
    dailyCapSeconds: number;
    monthlyCapSeconds: number;
    usedTodaySeconds: number;
    usedThisMonthSeconds: number;
    /** What a new meeting may use: the smaller of what is left today and what is left this month. */
    allowedSeconds: number;
}

/**
 * The free-room allowance (ADR-005, PLUGIN-ROADMAP B3 and B7). Used time is derived, never stored as a counter:
 * each reservation counts at its reserved seconds until the ledger holds the meeting's real duration, and then
 * counts that, plus any adjustments. The reservation service is the only caller that creates grants, and it
 * does so under a lock on the room, so there is exactly one writer per Channel.
 */
@Injectable()
export class BbbAllowanceService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly quotas: FreeRoomQuotaReader,
    ) {}

    async status(ctx: RequestContext, channelId: ID, now: Date = new Date()): Promise<AllowanceStatus> {
        const dayKey = istDayKey(now);
        const monthKey = istMonthKey(now);
        const caps = await this.quotas.capsFor(ctx, channelId);
        const [usedToday, usedMonth] = await Promise.all([
            this.used(ctx, channelId, 'dayKey', dayKey),
            this.used(ctx, channelId, 'monthKey', monthKey),
        ]);
        const dayLeft = Math.max(0, caps.dailySeconds - usedToday);
        const monthLeft = Math.max(0, caps.monthlySeconds - usedMonth);
        return {
            dayKey,
            monthKey,
            dailyCapSeconds: caps.dailySeconds,
            monthlyCapSeconds: caps.monthlySeconds,
            usedTodaySeconds: usedToday,
            usedThisMonthSeconds: usedMonth,
            allowedSeconds: Math.min(dayLeft, monthLeft),
        };
    }

    /** Creates the durable reservation for a meeting. Called only by the reservation service, inside its transaction. */
    async createGrant(
        ctx: RequestContext,
        input: { channelId: ID; meetingId: ID; reservedSeconds: number; now: Date },
    ): Promise<BbbAllowanceGrant> {
        return this.connection.getRepository(ctx, BbbAllowanceGrant).save(
            new BbbAllowanceGrant({
                channelId: input.channelId,
                meetingId: input.meetingId,
                dayKey: istDayKey(input.now),
                monthKey: istMonthKey(input.now),
                reservedSeconds: Math.floor(input.reservedSeconds),
            }),
        );
    }

    /**
     * Appends a usage fact for a meeting. Idempotent: the unique key (meeting, grant, kind) makes a second call
     * with the same meeting change nothing, so the completion path can run twice (B4). Returns whether a row
     * was written. A meeting that has no grant (it was never reserved) records nothing.
     */
    async appendUsage(
        ctx: RequestContext,
        input: { meetingId: ID; kind: BbbUsageKind; seconds: number; source: 'COMPLETION' | 'RELEASE' },
    ): Promise<boolean> {
        const grant = await this.connection
            .getRepository(ctx, BbbAllowanceGrant)
            .findOne({ where: { meetingId: input.meetingId } });
        if (!grant) {
            return false;
        }
        const seconds = Number.isFinite(input.seconds) ? Math.max(0, Math.floor(input.seconds)) : 0;
        const result = await this.connection
            .getRepository(ctx, BbbUsageLedgerEntry)
            .createQueryBuilder()
            .insert()
            .into(BbbUsageLedgerEntry)
            .values({
                meetingId: input.meetingId,
                grantId: grant.id,
                channelId: grant.channelId,
                kind: input.kind,
                seconds,
                source: input.source,
            })
            .orIgnore()
            .execute();
        return (result.identifiers ?? []).some(identifier => identifier && Object.keys(identifier).length > 0);
    }

    /** Gives the whole reservation back (the meeting never started): a zero-second duration settles the grant. */
    releaseReservation(ctx: RequestContext, meetingId: ID): Promise<boolean> {
        return this.appendUsage(ctx, { meetingId, kind: BbbUsageKind.MEETING_SECONDS, seconds: 0, source: 'RELEASE' });
    }

    /** A correction: credit (negative) or add (positive) seconds to a day without changing the original facts. */
    async adjust(
        ctx: RequestContext,
        input: {
            channelId: ID;
            meetingId?: ID | null;
            dayKey: string;
            deltaSeconds: number;
            reason: string;
            actorAdministratorId?: ID | null;
        },
    ): Promise<BbbUsageAdjustment> {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dayKey) || Number.isNaN(Date.parse(`${input.dayKey}T00:00:00Z`))) {
            throw new UserInputError('The adjustment day must be a date in the form YYYY-MM-DD.');
        }
        if (!Number.isInteger(input.deltaSeconds) || input.deltaSeconds === 0 || Math.abs(input.deltaSeconds) > 86_400) {
            throw new UserInputError('The adjustment must be a non-zero whole number of seconds, at most one day.');
        }
        const reason = (input.reason ?? '').trim();
        if (!reason || reason.length > 500) {
            throw new UserInputError('An adjustment needs a reason of at most 500 characters.');
        }
        return this.connection.getRepository(ctx, BbbUsageAdjustment).save(
            new BbbUsageAdjustment({
                channelId: input.channelId,
                meetingId: input.meetingId ?? null,
                dayKey: input.dayKey,
                monthKey: input.dayKey.slice(0, 7),
                deltaSeconds: input.deltaSeconds,
                reason,
                actorAdministratorId: input.actorAdministratorId ?? null,
            }),
        );
    }

    private async used(ctx: RequestContext, channelId: ID, field: 'dayKey' | 'monthKey', key: string): Promise<number> {
        const grants = await this.connection
            .getRepository(ctx, BbbAllowanceGrant)
            .createQueryBuilder('grant')
            .leftJoin(
                BbbUsageLedgerEntry,
                'ledger',
                'ledger.grantId = grant.id AND ledger.kind = :kind',
                { kind: BbbUsageKind.MEETING_SECONDS },
            )
            .select('COALESCE(SUM(COALESCE(ledger.seconds, grant.reservedSeconds)), 0)', 'used')
            .where('grant.channelId = :channelId', { channelId })
            .andWhere(`grant.${field} = :key`, { key })
            .getRawOne<{ used: string }>();
        const adjustments = await this.connection
            .getRepository(ctx, BbbUsageAdjustment)
            .createQueryBuilder('adjustment')
            .select('COALESCE(SUM(adjustment.deltaSeconds), 0)', 'delta')
            .where('adjustment.channelId = :channelId', { channelId })
            .andWhere(`adjustment.${field} = :key`, { key })
            .getRawOne<{ delta: string }>();
        return Math.max(0, Number(grants?.used ?? 0) + Number(adjustments?.delta ?? 0));
    }
}
