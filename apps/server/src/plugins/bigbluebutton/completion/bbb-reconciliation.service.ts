import { Inject, Injectable } from '@nestjs/common';
import { Logger, RequestContext, TransactionalConnection } from '@vendure/core';
import { LessThanOrEqual } from 'typeorm';

import { BbbMeetingState } from '../bbb.types';
import { BbbApiClient, BbbApiError, BbbUnavailableError } from '../client/bbb-api.client';
import {
    BBB_FORCE_END_AFTER_SECONDS,
    BBB_PLUGIN_OPTIONS,
    BBB_RECONCILE_BATCH,
    BBB_RECONCILE_MIN_AGE_SECONDS,
    loggerCtx,
} from '../constants';
import { ResolvedBigBlueButtonPluginOptions } from '../bigbluebutton.options';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbServerService } from '../services/bbb-server.service';
import { BbbMeetingCompletionService, CompletionEndBasis } from './bbb-meeting-completion.service';

export interface ReconcileSummary {
    checked: number;
    completed: number;
    stillRunning: number;
    /** BBB could not be asked, or answered with something unverifiable: nothing was changed (B9). */
    skipped: number;
    endRequested: number;
}

/**
 * Finds running meetings whose end was missed (no callback, or a lost one) and completes them, but only when BBB
 * itself confirms the end (PLUGIN-ROADMAP B9): it answers `notFound` (the meeting is gone) or reports an end
 * time. An outage, a timeout, a checksum refusal or a garbled answer means skip and log, never close. A meeting
 * is left alone for its first 90 seconds. If BBB still says it is running five minutes after its scheduled end,
 * BBB is asked to end it, and the next run confirms. Billing is capped at the reservation either way.
 */
@Injectable()
export class BbbReconciliationService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly servers: BbbServerService,
        private readonly client: BbbApiClient,
        private readonly completion: BbbMeetingCompletionService,
        @Inject(BBB_PLUGIN_OPTIONS) private readonly options: ResolvedBigBlueButtonPluginOptions,
    ) {}

    async run(ctx: RequestContext, now: Date = new Date()): Promise<ReconcileSummary> {
        const summary: ReconcileSummary = { checked: 0, completed: 0, stillRunning: 0, skipped: 0, endRequested: 0 };
        const meetings = await this.connection.getRepository(ctx, BbbMeeting).find({
            where: {
                state: BbbMeetingState.ACTIVE,
                startedAt: LessThanOrEqual(new Date(now.getTime() - BBB_RECONCILE_MIN_AGE_SECONDS * 1000)),
            },
            order: { startedAt: 'ASC' },
            take: BBB_RECONCILE_BATCH,
        });
        for (const meeting of meetings) {
            summary.checked++;
            try {
                const outcome = await this.reconcileOne(ctx, meeting, now);
                summary[outcome]++;
            } catch (error) {
                summary.skipped++;
                // Alert-worthy (PLUGIN-ROADMAP B9). The message never holds a URL or a secret.
                Logger.warn(`BBB reconciliation skipped meeting ${String(meeting.id)}: ${(error as Error).message}`, loggerCtx);
            }
        }
        if (summary.skipped > 0) {
            Logger.warn(`BBB reconciliation could not verify ${summary.skipped} meeting(s) this run; nothing was closed for them.`, loggerCtx);
        }
        return summary;
    }

    private async reconcileOne(
        ctx: RequestContext,
        meeting: BbbMeeting,
        now: Date,
    ): Promise<'completed' | 'stillRunning' | 'skipped' | 'endRequested'> {
        if (!meeting.serverId) {
            throw new Error('The meeting has no BBB server.');
        }
        const credentials = await this.servers.getCredentials(ctx, meeting.serverId);
        let info;
        try {
            info = await this.client.getMeetingInfo(credentials, meeting.bbbMeetingId);
        } catch (error) {
            if (error instanceof BbbUnavailableError || error instanceof BbbApiError) {
                throw new Error(`BBB could not confirm the meeting (${error.name}).`);
            }
            throw error;
        }

        if (!info) {
            // BBB no longer knows the meeting: it ended and was cleaned up. Its own end time is gone, so use the
            // scheduled end if that has passed, otherwise now. Billing is capped at the reservation anyway.
            const scheduled = meeting.scheduledEndAt?.getTime();
            const endedAt = scheduled != null && scheduled <= now.getTime() ? new Date(scheduled) : now;
            return this.finish(ctx, meeting, endedAt, scheduled != null && scheduled <= now.getTime() ? 'SCHEDULED_END' : 'RECONCILIATION_TIME');
        }
        if (info.endTime && info.endTime > 0) {
            return this.finish(ctx, meeting, new Date(Math.min(info.endTime, now.getTime())), 'BBB_END_TIME');
        }

        const scheduled = meeting.scheduledEndAt?.getTime();
        if (scheduled != null && now.getTime() >= scheduled + BBB_FORCE_END_AFTER_SECONDS * 1000) {
            await this.client.endMeeting(credentials, meeting.bbbMeetingId);
            return 'endRequested';
        }
        return 'stillRunning';
    }

    private async finish(
        ctx: RequestContext,
        meeting: BbbMeeting,
        endedAt: Date,
        endBasis: CompletionEndBasis,
    ): Promise<'completed' | 'stillRunning'> {
        const result = await this.completion.complete(ctx, meeting.id, { endedAt, source: 'RECONCILIATION', endBasis });
        // A concurrent completion (the callback) is fine: the meeting is closed either way.
        return result.completed ? 'completed' : 'stillRunning';
    }
}
