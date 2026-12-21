import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ID, Logger, RequestContext, RequestContextService, TransactionalConnection } from '@vendure/core';
import { LessThan } from 'typeorm';

import { BbbMeetingState } from '../bbb.types';
import { BBB_INBOX_MAX_ATTEMPTS, loggerCtx } from '../constants';
import { BbbMeetingCompletionService } from '../completion/bbb-meeting-completion.service';
import { BbbMeeting } from '../entities/bbb-meeting.entity';
import { BbbInboxStatus, BbbWebhookInbox } from '../entities/bbb-webhook-inbox.entity';
import { BbbServerService } from '../services/bbb-server.service';
import { verifyBbbCallbackToken } from './bbb-callback-token';

const BBB_MEETING_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
/** A saved callback is retried by the scheduled task only after this long, so the first attempt is not raced. */
const RETRY_AFTER_MS = 30_000;

/**
 * Receives BBB's end-of-meeting callback (PLUGIN-ROADMAP B8). Order matters: verify the token, then save the
 * event, then act on it. A token that does not verify is a `401`, never saved and never retried by BBB.
 * An unknown meeting is the same `401`, so the answer does not tell a stranger which meetings exist. A verified
 * callback is always answered with success once it is saved, even when acting on it fails: the saved row is
 * retried by `retryPending`, so BBB has no reason to call again.
 */
@Injectable()
export class BbbCallbackService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly requestContextService: RequestContextService,
        private readonly servers: BbbServerService,
        private readonly completion: BbbMeetingCompletionService,
    ) {}

    async ingest(ctx: RequestContext, input: { meetingId: unknown; token: unknown }): Promise<void> {
        const meetingId = typeof input.meetingId === 'string' ? input.meetingId : '';
        if (!BBB_MEETING_ID_PATTERN.test(meetingId)) {
            throw new UnauthorizedException();
        }
        const meeting = await this.connection.getRepository(ctx, BbbMeeting).findOne({ where: { bbbMeetingId: meetingId } });
        if (!meeting?.serverId) {
            throw new UnauthorizedException();
        }
        let verified = false;
        try {
            const credentials = await this.servers.getCredentials(ctx, meeting.serverId);
            verified = verifyBbbCallbackToken(credentials.secret, meetingId, input.token);
        } catch {
            // The server is gone or its secret cannot be read: the token cannot be verified, so it is refused.
        }
        if (!verified) {
            Logger.warn('A BBB end callback was refused: the token did not verify.', loggerCtx);
            throw new UnauthorizedException();
        }

        // The meeting's own id only, never the token or BBB's meeting id.
        Logger.info(`A BBB end callback for meeting ${String(meeting.id)} was verified.`, loggerCtx);

        // Persist before processing. The unique index keeps the first callback for a meeting.
        // `createdAt` is written from this process's clock on purpose: it is the end time the meeting is billed to,
        // and it is compared with `startedAt`, which this process wrote. The database default would use the
        // database's time zone, which can differ from this process's by hours and turn the billed time into the
        // minimum or the whole reservation.
        const inboxRepo = this.connection.getRepository(ctx, BbbWebhookInbox);
        await inboxRepo
            .createQueryBuilder()
            .insert()
            .into(BbbWebhookInbox)
            .values({ bbbMeetingId: meetingId, status: BbbInboxStatus.RECEIVED, attempts: 0, createdAt: new Date() })
            .orIgnore()
            .execute();
        const row = await inboxRepo.findOneOrFail({ where: { bbbMeetingId: meetingId } });
        await this.process(ctx, row.id);
    }

    /** Acts on one saved callback. Never throws: a failure is kept on the row and retried later. */
    async process(ctx: RequestContext, inboxId: ID): Promise<void> {
        const inboxRepo = this.connection.getRepository(ctx, BbbWebhookInbox);
        const row = await inboxRepo.findOne({ where: { id: inboxId } });
        if (!row || row.status !== BbbInboxStatus.RECEIVED) {
            return;
        }
        try {
            const meeting = await this.connection.getRepository(ctx, BbbMeeting).findOne({ where: { bbbMeetingId: row.bbbMeetingId } });
            if (!meeting) {
                return await this.finish(ctx, row, BbbInboxStatus.IGNORED, 'The meeting does not exist.');
            }
            const result = await this.completion.complete(ctx, meeting.id, {
                endedAt: row.createdAt,
                source: 'WEBHOOK',
                endBasis: 'CALLBACK_RECEIVED_AT',
            });
            if (result.completed) {
                return await this.finish(ctx, row, BbbInboxStatus.PROCESSED, null);
            }
            if (meeting.state === BbbMeetingState.COMPLETED) {
                return await this.finish(ctx, row, BbbInboxStatus.IGNORED, 'The meeting was already completed.');
            }
            if (meeting.state === BbbMeetingState.FAILED) {
                return await this.finish(ctx, row, BbbInboxStatus.IGNORED, 'The meeting never ran.');
            }
            // PENDING or PROVISIONING: the callback came before BBB confirmed the create. Try again later.
            await this.retryLater(ctx, row, 'The meeting is not running yet.');
        } catch (error) {
            await this.retryLater(ctx, row, (error as Error).message);
        }
    }

    /** Scheduled safety net: runs saved callbacks that were not finished (a crash, a locked row, a slow create). */
    async retryPending(ctx: RequestContext, now: Date = new Date()): Promise<{ retried: number }> {
        const rows = await this.connection.getRepository(ctx, BbbWebhookInbox).find({
            where: { status: BbbInboxStatus.RECEIVED, createdAt: LessThan(new Date(now.getTime() - RETRY_AFTER_MS)) },
            order: { createdAt: 'ASC' },
            take: 50,
        });
        for (const row of rows) {
            await this.process(ctx, row.id);
        }
        return { retried: rows.length };
    }

    private async finish(ctx: RequestContext, row: BbbWebhookInbox, status: BbbInboxStatus, note: string | null): Promise<void> {
        await this.connection.getRepository(ctx, BbbWebhookInbox).update(
            { id: row.id },
            { status, processedAt: new Date(), attempts: row.attempts + 1, lastError: note },
        );
    }

    private async retryLater(ctx: RequestContext, row: BbbWebhookInbox, reason: string): Promise<void> {
        const attempts = row.attempts + 1;
        const failed = attempts >= BBB_INBOX_MAX_ATTEMPTS;
        await this.connection.getRepository(ctx, BbbWebhookInbox).update(
            { id: row.id },
            { attempts, lastError: reason.slice(0, 500), status: failed ? BbbInboxStatus.FAILED : BbbInboxStatus.RECEIVED },
        );
        if (failed) {
            // The reconciliation job still closes the meeting once BBB confirms it ended. This only needs an operator's eye.
            Logger.error(`A BBB end callback for meeting ${row.bbbMeetingId} failed ${attempts} times: ${reason}`, loggerCtx);
        }
    }
}
