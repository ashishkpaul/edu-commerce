import { createHmac, timingSafeEqual } from 'crypto';

/**
 * The token that proves an end-of-meeting callback came from the BBB server that runs the meeting (PLUGIN-ROADMAP B8).
 * BBB's `meetingEndedURL` callback carries no signature, so the URL we give BBB at `create` time holds this token:
 * an HMAC-SHA256, keyed with that server's shared secret, over the meeting's own BBB id. A token for one meeting
 * is useless for another, and changing the server secret makes old tokens stop working (reconciliation covers that).
 * Pure functions, so they are tested without a database.
 */
export function bbbCallbackToken(serverSecret: string, bbbMeetingId: string): string {
    return createHmac('sha256', serverSecret).update(`bbb-meeting-ended\n${bbbMeetingId}`, 'utf8').digest('hex');
}

/** Constant-time check. A malformed or wrong-length value is simply false. */
export function verifyBbbCallbackToken(serverSecret: string, bbbMeetingId: string, presented: unknown): boolean {
    if (typeof presented !== 'string' || !/^[0-9a-f]{64}$/.test(presented)) {
        return false;
    }
    const expected = Buffer.from(bbbCallbackToken(serverSecret, bbbMeetingId), 'hex');
    const given = Buffer.from(presented, 'hex');
    return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The URL BBB is told to call. `meetingID` and `recordingmarks` are added by BBB. */
export function buildMeetingEndedUrl(baseUrl: string, path: string, token: string): string {
    return `${baseUrl.replace(/\/+$/, '')}/${path}?token=${token}`;
}
