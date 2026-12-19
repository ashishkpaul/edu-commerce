import { describe, expect, it } from 'vitest';

import { bbbCallbackToken, buildMeetingEndedUrl, verifyBbbCallbackToken } from '../callback/bbb-callback-token';
import { billedSecondsFor } from '../completion/bbb-meeting-completion.service';

describe('end callback token', () => {
    const token = bbbCallbackToken('secret-one', 'meeting-1');

    it('is 64 hex characters and verifies for the same server and meeting only', () => {
        expect(token).toMatch(/^[0-9a-f]{64}$/);
        expect(verifyBbbCallbackToken('secret-one', 'meeting-1', token)).toBe(true);
        expect(verifyBbbCallbackToken('secret-two', 'meeting-1', token)).toBe(false);
        expect(verifyBbbCallbackToken('secret-one', 'meeting-2', token)).toBe(false);
    });

    it('treats a malformed value as a failed check, not an error', () => {
        for (const bad of [undefined, null, 5, '', 'abc', token.toUpperCase(), `${token}00`, token.slice(1), ['x']]) {
            expect(verifyBbbCallbackToken('secret-one', 'meeting-1', bad)).toBe(false);
        }
    });

    it('builds the URL BBB is given, without a doubled slash and without the secret', () => {
        const url = buildMeetingEndedUrl('https://api.example.test/', 'webhooks/bbb/meeting-ended', token);
        expect(url).toBe(`https://api.example.test/webhooks/bbb/meeting-ended?token=${token}`);
        expect(url).not.toContain('secret-one');
    });
});

describe('billedSecondsFor', () => {
    const start = new Date('2026-12-19T10:00:00Z');
    it('bills whole seconds that ran', () => {
        expect(billedSecondsFor(start, new Date('2026-12-19T10:10:00.900Z'), 2700)).toBe(600);
    });
    it('never bills more than the reservation, a negative time, or a meeting with no start', () => {
        expect(billedSecondsFor(start, new Date('2026-12-19T15:00:00Z'), 2700)).toBe(2700);
        expect(billedSecondsFor(start, new Date('2026-12-19T09:00:00Z'), 2700)).toBe(0);
        expect(billedSecondsFor(null, new Date('2026-12-19T10:10:00Z'), 2700)).toBe(0);
        expect(billedSecondsFor(start, new Date('invalid'), 2700)).toBe(0);
        expect(billedSecondsFor(start, new Date('2026-12-19T10:10:00Z'), -5)).toBe(0);
    });
});
