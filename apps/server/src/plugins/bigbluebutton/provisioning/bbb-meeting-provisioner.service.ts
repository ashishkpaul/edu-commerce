import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
    EventBus,
    ID,
    JobQueue,
    JobQueueService,
    Logger,
    RequestContext,
    RequestContextService,
    TransactionalConnection,
} from '@vendure/core';
import { In, LessThan } from 'typeorm';

import { BbbAllowanceService } from '../allowance/bbb-allowance.service';
import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import { BbbApiClient, BbbApiError, BbbUnavailableError } from '../client/bbb-api.client';
import { FREE_ROOM_MAX_PARTICIPANTS, bbbMeetingName, recordFlagFor } from '../bbb-meeting-params';
import { BbbMeetingReservedEvent } from '../bbb-events';
import { buildMeetingEndedUrl, bbbCallbackToken } from '../callback/bbb-callback-token';
import { BBB_MEETING_ENDED_PATH, BBB_PLUGIN_OPTIONS, BBB_PROVISIONING_QUEUE, loggerCtx } from '../constants';
import { ResolvedBigBlueButtonPluginOptions } from '../bigbluebutton.options';
import { BbbAllowanceGrant } from '../entities/bbb-allowance-grant.entity';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbRoom } from '../entities/bbb-room.entity';
import { BbbUsageKind, BbbUsageLedgerEntry } from '../entities/bbb-usage-ledger-entry.entity';
import { BbbServerService } from '../services/bbb-server.service';
import { BbbConcurrentModificationError, BbbStateService } from '../services/bbb-state.service';
import { IllegalBbbTransitionError } from '../bbb-state-machines';

export type ProvisionOutcome = 'activated' | 'failed' | 'skipped';

interface ProvisioningJobData {
    meetingId: string;
}

const STALE_PENDING_MS = 30_000;
const STALE_PROVISIONING_MS = 120_000;

/**
 * Creates the meeting on the BBB server, in a queue worker that starts only after the reservation committed
 * (PLUGIN-ROADMAP B2). The job carries the meeting id, re-reads the meeting, and can run twice: BBB `create` is
 * idempotent for one `meetingID`, and a timeout is checked with `getMeetingInfo` before anything is retried, so a
 * meeting is never created twice (ADR-006). A refusal from BBB fails the meeting for good and gives the reserved
 * time back; a timeout or outage is retried by the queue up to `maxCreateAttempts`.
 */
@Injectable()
export class BbbMeetingProvisionerService implements OnModuleInit {
    private queue?: JobQueue<ProvisioningJobData>;

    constructor(
        private readonly connection: TransactionalConnection,
        private readonly jobQueueService: JobQueueService,
        private readonly eventBus: EventBus,
        private readonly requestContextService: RequestContextService,
        private readonly servers: BbbServerService,
        private readonly client: BbbApiClient,
        private readonly state: BbbStateService,
        private readonly allowance: BbbAllowanceService,
        @Inject(BBB_PLUGIN_OPTIONS) private readonly options: ResolvedBigBlueButtonPluginOptions,
    ) {}

    async onModuleInit(): Promise<void> {
        this.queue = await this.jobQueueService.createQueue<ProvisioningJobData>({
            name: BBB_PROVISIONING_QUEUE,
            process: async job => {
                await this.provision(job.data.meetingId);
            },
        });
        this.eventBus.ofType(BbbMeetingReservedEvent).subscribe(event => {
            this.enqueue(event.meetingId).catch(error =>
                // The meeting row is durable, so the recovery task will queue it again.
                Logger.warn(`Could not queue provisioning for meeting ${String(event.meetingId)}: ${(error as Error).message}`, loggerCtx),
            );
        });
    }

    async enqueue(meetingId: ID): Promise<void> {
        if (!this.queue) {
            throw new Error('The BBB provisioning queue is not ready.');
        }
        await this.queue.add({ meetingId: String(meetingId) }, { retries: this.options.maxCreateAttempts - 1 });
    }

    /** Runs one provisioning attempt. Throws only when the queue should retry. */
    async provision(meetingId: ID): Promise<ProvisionOutcome> {
        const ctx = await this.adminCtx();
        const meetings = this.connection.getRepository(ctx, BbbMeeting);
        const found = await meetings.findOne({ where: { id: meetingId } });
        if (!found || (found.state !== BbbMeetingState.PENDING && found.state !== BbbMeetingState.PROVISIONING)) {
            return 'skipped';
        }

        let meeting = found;
        try {
            if (meeting.state === BbbMeetingState.PENDING) {
                meeting = await this.state.transitionMeeting(ctx, meeting.id, BbbMeetingState.PROVISIONING, {
                    expectedVersion: meeting.version,
                    patch: { attemptCount: meeting.attemptCount + 1 },
                });
            } else {
                await meetings.increment({ id: meeting.id }, 'attemptCount', 1);
                meeting = (await meetings.findOneOrFail({ where: { id: meeting.id } })) as BbbMeeting;
            }
        } catch (error) {
            if (error instanceof BbbConcurrentModificationError || error instanceof IllegalBbbTransitionError) {
                return 'skipped'; // another worker has this meeting
            }
            throw error;
        }

        if (meeting.attemptCount > this.options.maxCreateAttempts) {
            await this.fail(ctx, meeting, 'The meeting could not be created after several attempts.');
            return 'failed';
        }
        if (!meeting.serverId) {
            await this.fail(ctx, meeting, 'The meeting has no BBB server.');
            return 'failed';
        }

        const room = (await this.connection.getRepository(ctx, BbbRoom).findOne({ where: { id: meeting.roomId } })) as BbbRoom;
        const credentials = await this.servers.getCredentials(ctx, meeting.serverId);
        const durationMinutes = Math.max(
            1,
            Math.ceil(((meeting.scheduledEndAt?.getTime() ?? Date.now()) - Date.now()) / 60_000),
        );

        try {
            const created = await this.client.createMeeting(credentials, {
                name: bbbMeetingName(room.name),
                meetingID: meeting.bbbMeetingId,
                duration: durationMinutes,
                maxParticipants: FREE_ROOM_MAX_PARTICIPANTS,
                record: recordFlagFor(room.kind),
                meetingEndedURL: this.options.callbackBaseUrl
                    ? buildMeetingEndedUrl(
                          this.options.callbackBaseUrl,
                          BBB_MEETING_ENDED_PATH,
                          bbbCallbackToken(credentials.secret, meeting.bbbMeetingId),
                      )
                    : undefined,
            });
            await this.activate(ctx, meeting, created.internalMeetingID);
            return 'activated';
        } catch (error) {
            if (error instanceof BbbApiError) {
                await this.fail(ctx, meeting, `BigBlueButton refused the meeting (${error.messageKey}).`);
                return 'failed';
            }
            if (!(error instanceof BbbUnavailableError)) {
                throw error;
            }
            // The create call may have reached BBB. Ask before retrying, so one meeting is never created twice.
            try {
                const info = await this.client.getMeetingInfo(credentials, meeting.bbbMeetingId);
                if (info?.internalMeetingID) {
                    await this.activate(ctx, meeting, info.internalMeetingID);
                    return 'activated';
                }
            } catch {
                // BBB is still unreachable: handled below with the retry.
            }
            if (meeting.attemptCount >= this.options.maxCreateAttempts) {
                await this.fail(ctx, meeting, 'BigBlueButton could not be reached.');
                return 'failed';
            }
            throw error; // the queue retries
        }
    }

    /**
     * Safety net for a lost job or a crash (running meetings are reconciled by `BbbReconciliationService`): queue
     * meetings that sat in PENDING or PROVISIONING too long, and give back the reservation of failed meetings
     * that were never settled.
     */
    async recover(ctx: RequestContext, now: Date = new Date()): Promise<{ requeued: number; released: number }> {
        const meetings = this.connection.getRepository(ctx, BbbMeeting);
        const stalePending = await meetings.find({
            where: { state: BbbMeetingState.PENDING, createdAt: LessThan(new Date(now.getTime() - STALE_PENDING_MS)) },
            take: 100,
        });
        const staleProvisioning = await meetings.find({
            where: { state: BbbMeetingState.PROVISIONING, updatedAt: LessThan(new Date(now.getTime() - STALE_PROVISIONING_MS)) },
            take: 100,
        });
        let requeued = 0;
        for (const meeting of [...stalePending, ...staleProvisioning]) {
            try {
                await this.enqueue(meeting.id);
                requeued++;
            } catch (error) {
                Logger.warn(`Could not requeue meeting ${String(meeting.id)}: ${(error as Error).message}`, loggerCtx);
            }
        }

        const unsettled = await meetings
            .createQueryBuilder('meeting')
            .innerJoin(BbbAllowanceGrant, 'grant', 'grant.meetingId = meeting.id')
            .leftJoin(BbbUsageLedgerEntry, 'ledger', 'ledger.grantId = grant.id AND ledger.kind = :kind', {
                kind: BbbUsageKind.MEETING_SECONDS,
            })
            .where('meeting.state IN (:...states)', { states: [BbbMeetingState.FAILED] })
            .andWhere('ledger.id IS NULL')
            .take(100)
            .getMany();
        let released = 0;
        for (const meeting of unsettled) {
            if (await this.allowance.releaseReservation(ctx, meeting.id)) released++;
        }
        return { requeued, released };
    }

    private async activate(ctx: RequestContext, meeting: BbbMeeting, internalMeetingId: string): Promise<void> {
        await this.state.transitionMeeting(ctx, meeting.id, BbbMeetingState.ACTIVE, {
            patch: { internalMeetingId, startedAt: new Date(), lastError: null },
        });
        const room = await this.connection.getRepository(ctx, BbbRoom).findOne({ where: { id: meeting.roomId } });
        if (room?.state === BbbRoomState.PROVISIONING) {
            await this.state.transitionRoom(ctx, room.id, BbbRoomState.ACTIVE, { patch: { lastError: null } });
        }
    }

    /** The meeting cannot run. Mark it first, so no more work is queued, then the room, then give the time back. */
    private async fail(ctx: RequestContext, meeting: BbbMeeting, reason: string): Promise<void> {
        const message = reason.slice(0, 500);
        await this.state.transitionMeeting(ctx, meeting.id, BbbMeetingState.FAILED, { patch: { lastError: message } });
        const room = await this.connection.getRepository(ctx, BbbRoom).findOne({ where: { id: meeting.roomId } });
        if (room?.state === BbbRoomState.PROVISIONING) {
            await this.state.transitionRoom(ctx, room.id, BbbRoomState.FAILED, {
                patch: { lastError: message, failureCount: room.failureCount + 1 },
            });
        }
        await this.allowance.releaseReservation(ctx, meeting.id);
        Logger.warn(`BBB meeting ${String(meeting.id)} failed: ${message}`, loggerCtx);
    }

    private adminCtx(): Promise<RequestContext> {
        return this.requestContextService.create({ apiType: 'admin' });
    }
}
