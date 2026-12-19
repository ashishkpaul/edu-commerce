import { Inject, Injectable } from '@nestjs/common';

import { BBB_PLUGIN_OPTIONS } from '../constants';
import { ResolvedBigBlueButtonPluginOptions } from '../bigbluebutton.options';
import { BbbServerCredentials } from '../services/bbb-server.service';
import { signedBbbUrl } from './bbb-checksum';
import { BbbMalformedResponseError, BbbResponse, asBool, asInt, parseBbbResponse } from './bbb-xml';

const MAX_RESPONSE_BYTES = 1_000_000;

/**
 * BBB could not be reached, did not answer in time, or answered with something unusable. The call may or may
 * not have taken effect on the server, so a caller that must not duplicate work checks with `getMeetingInfo`
 * before it retries (ADR-006).
 */
export class BbbUnavailableError extends Error {
    constructor(reason: string) {
        super(reason);
        this.name = 'BbbUnavailableError';
    }
}

/** BBB answered and refused (`returncode=FAILED`). Retrying the same call will not help. */
export class BbbApiError extends Error {
    constructor(
        readonly messageKey: string,
        message: string,
    ) {
        super(message);
        this.name = 'BbbApiError';
    }
}

export interface BbbCreateParams {
    name: string;
    meetingID: string;
    /** Minutes. BBB ends the meeting when this runs out. */
    duration: number;
    maxParticipants: number;
    record: boolean;
    logoutURL?: string;
    /** BBB calls this with GET when the meeting ends and adds `meetingID` and `recordingmarks` to it (Task 14.5). */
    meetingEndedURL?: string;
    meta?: Record<string, string>;
}

export interface BbbCreateResult {
    internalMeetingID: string;
    createTime?: number;
    /** True when BBB reports the meeting already existed (`duplicateWarning`): a retried create, not a new one. */
    duplicate: boolean;
}

export interface BbbAttendee {
    userID: string;
    fullName: string;
    role: string;
}

export interface BbbMeetingInfo {
    meetingID: string;
    internalMeetingID?: string;
    createTime?: number;
    running: boolean;
    participantCount: number;
    moderatorCount: number;
    startTime?: number;
    endTime?: number;
    attendees: BbbAttendee[];
}

/**
 * Minimal BBB API client for release 1.0: `create`, `getMeetingInfo`, `end`. It signs each call, uses a hard
 * timeout, refuses redirects and oversized answers, and never logs a URL (the checksum derives from the
 * secret). `join` URLs are built per request (`buildJoinUrl`, Task 14.4) and are never stored.
 */
@Injectable()
export class BbbApiClient {
    constructor(@Inject(BBB_PLUGIN_OPTIONS) private readonly options: ResolvedBigBlueButtonPluginOptions) {}

    async createMeeting(server: BbbServerCredentials, params: BbbCreateParams): Promise<BbbCreateResult> {
        const response = await this.call(server, 'create', {
            name: params.name,
            meetingID: params.meetingID,
            duration: params.duration,
            maxParticipants: params.maxParticipants,
            record: params.record,
            logoutURL: params.logoutURL,
            meetingEndedURL: params.meetingEndedURL,
            ...Object.fromEntries(Object.entries(params.meta ?? {}).map(([k, v]) => [`meta_${k}`, v])),
        });
        this.assertSuccess(response);
        const internalMeetingID = response.body.internalMeetingID;
        if (typeof internalMeetingID !== 'string' || !internalMeetingID) {
            throw new BbbUnavailableError('BBB create did not return an internal meeting id.');
        }
        return {
            internalMeetingID,
            createTime: asInt(response.body.createTime),
            duplicate: response.messageKey === 'duplicateWarning',
        };
    }

    /** Returns `undefined` when BBB does not know the meeting (never created, or already ended and cleaned up). */
    async getMeetingInfo(server: BbbServerCredentials, meetingID: string): Promise<BbbMeetingInfo | undefined> {
        const response = await this.call(server, 'getMeetingInfo', { meetingID });
        if (response.returncode === 'FAILED' && response.messageKey === 'notFound') {
            return undefined;
        }
        this.assertSuccess(response);
        const attendeesNode = response.body.attendees as { attendee?: Array<Record<string, unknown>> } | string | undefined;
        const attendees: BbbAttendee[] =
            attendeesNode && typeof attendeesNode === 'object'
                ? (attendeesNode.attendee ?? []).map(a => ({
                      userID: String(a.userID ?? ''),
                      fullName: String(a.fullName ?? ''),
                      role: String(a.role ?? ''),
                  }))
                : [];
        return {
            meetingID: String(response.body.meetingID ?? meetingID),
            internalMeetingID: typeof response.body.internalMeetingID === 'string' ? response.body.internalMeetingID : undefined,
            createTime: asInt(response.body.createTime),
            running: asBool(response.body.running),
            participantCount: asInt(response.body.participantCount) ?? 0,
            moderatorCount: asInt(response.body.moderatorCount) ?? 0,
            startTime: asInt(response.body.startTime),
            endTime: asInt(response.body.endTime),
            attendees,
        };
    }

    /** Asks BBB to end the meeting. The call is asynchronous: confirm with `getMeetingInfo` afterwards. */
    async endMeeting(server: BbbServerCredentials, meetingID: string): Promise<void> {
        const response = await this.call(server, 'end', { meetingID });
        if (response.returncode === 'FAILED' && response.messageKey === 'notFound') {
            return;
        }
        this.assertSuccess(response);
    }

    /**
     * The signed URL a person opens to enter a meeting. It is built per request and handed straight to the caller:
     * it is never stored or logged, because it lets whoever holds it into the meeting (PLUGIN-ROADMAP B5). BBB has
     * no `join` response to read, the browser follows the URL, so this makes no network call.
     */
    buildJoinUrl(
        server: BbbServerCredentials,
        params: { meetingID: string; fullName: string; role: 'MODERATOR' | 'VIEWER'; userID: string },
    ): string {
        return signedBbbUrl(
            server.apiUrl,
            'join',
            {
                fullName: params.fullName,
                meetingID: params.meetingID,
                role: params.role,
                userID: params.userID,
                redirect: true,
            },
            server.secret,
            server.checksumAlgorithm,
        );
    }

    private assertSuccess(response: BbbResponse): void {
        if (response.returncode !== 'SUCCESS') {
            throw new BbbApiError(response.messageKey ?? 'unknown', response.message ?? 'BigBlueButton refused the request.');
        }
    }

    private async call(
        server: BbbServerCredentials,
        callName: string,
        params: Record<string, string | number | boolean | undefined>,
    ): Promise<BbbResponse> {
        const url = signedBbbUrl(server.apiUrl, callName, params, server.secret, server.checksumAlgorithm);
        let text: string;
        try {
            const res = await fetch(url, {
                method: 'GET',
                redirect: 'error',
                signal: AbortSignal.timeout(this.options.requestTimeoutMs),
                headers: { accept: 'application/xml, text/xml' },
            });
            if (res.status >= 500) {
                throw new BbbUnavailableError(`BBB answered with HTTP ${res.status}.`);
            }
            text = await this.readLimited(res);
        } catch (error) {
            if (error instanceof BbbUnavailableError) throw error;
            // Network failure, timeout, refused redirect: say what happened, never include the URL.
            throw new BbbUnavailableError(`BBB could not be reached (${(error as Error).name || 'error'}).`);
        }
        try {
            return parseBbbResponse(text);
        } catch (error) {
            if (error instanceof BbbMalformedResponseError) {
                throw new BbbUnavailableError(error.message);
            }
            throw error;
        }
    }

    private async readLimited(res: Response): Promise<string> {
        const declared = Number(res.headers.get('content-length'));
        if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
            throw new BbbUnavailableError('The BBB response is too large.');
        }
        const reader = res.body?.getReader();
        if (!reader) return '';
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > MAX_RESPONSE_BYTES) {
                await reader.cancel();
                throw new BbbUnavailableError('The BBB response is too large.');
            }
            chunks.push(value);
        }
        return Buffer.concat(chunks).toString('utf8');
    }
}
