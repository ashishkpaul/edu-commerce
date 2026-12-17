import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { resolveBigBlueButtonOptions } from '../bigbluebutton.options';
import { BbbApiClient, BbbApiError, BbbUnavailableError } from '../client/bbb-api.client';
import { FakeBbbServer } from './fake-bbb-server';

const SECRET = 'a-long-shared-secret-for-the-fake-bbb';
const fake = new FakeBbbServer(SECRET, 'sha256');
const client = new BbbApiClient(resolveBigBlueButtonOptions({ requestTimeoutMs: 2000 }));
const creds = () => ({ id: 1, apiUrl: fake.apiUrl, secret: SECRET, checksumAlgorithm: 'sha256' as const });
const create = () => ({ name: 'Free room', meetingID: 'room-1', duration: 52, maxParticipants: 2, record: false });

beforeAll(() => fake.start());
afterAll(() => fake.stop());
beforeEach(() => fake.reset());

describe('BbbApiClient', () => {
    it('creates a meeting with a valid checksum and sends the free-room parameters', async () => {
        const result = await client.createMeeting(creds(), create());
        expect(result).toMatchObject({ internalMeetingID: 'internal-1', duplicate: false });
        expect(fake.callsTo('create')[0].params).toMatchObject({
            name: 'Free room',
            meetingID: 'room-1',
            duration: '52',
            maxParticipants: '2',
            record: 'false',
        });
    });

    it('reports a repeated create as a duplicate, not a second meeting', async () => {
        await client.createMeeting(creds(), create());
        const again = await client.createMeeting(creds(), create());
        expect(again).toMatchObject({ internalMeetingID: 'internal-1', duplicate: true });
        expect(fake.meetings.size).toBe(1);
    });

    it('signs with the algorithm the server uses, and a wrong secret is refused by BBB', async () => {
        await expect(client.createMeeting({ ...creds(), secret: 'x'.repeat(30) }, create())).rejects.toMatchObject({
            name: 'BbbApiError',
            messageKey: 'checksumError',
        });
        await expect(client.createMeeting({ ...creds(), checksumAlgorithm: 'sha1' }, create())).rejects.toBeInstanceOf(BbbApiError);
    });

    it('reads getMeetingInfo with attendees and their roles', async () => {
        await client.createMeeting(creds(), create());
        const info = await client.getMeetingInfo(creds(), 'room-1');
        expect(info).toMatchObject({ running: true, participantCount: 2, moderatorCount: 1, internalMeetingID: 'internal-1' });
        expect(info?.attendees).toEqual([
            { userID: 'u1', fullName: 'Asha K', role: 'MODERATOR' },
            { userID: 'u2', fullName: 'Ravi S', role: 'VIEWER' },
        ]);
    });

    it('returns undefined for a meeting BBB does not know', async () => {
        expect(await client.getMeetingInfo(creds(), 'never-created')).toBeUndefined();
    });

    it('ends a meeting, and treats an unknown meeting as already ended', async () => {
        await client.createMeeting(creds(), create());
        await expect(client.endMeeting(creds(), 'room-1')).resolves.toBeUndefined();
        await expect(client.endMeeting(creds(), 'gone')).resolves.toBeUndefined();
    });

    it('turns a refusal into a BbbApiError that carries the message key', async () => {
        fake.mode = 'refuse';
        await expect(client.createMeeting(creds(), create())).rejects.toMatchObject({ name: 'BbbApiError', messageKey: 'invalidParameter' });
    });

    it('treats an outage, a garbage answer, a redirect and an oversized answer as unavailable', async () => {
        for (const mode of ['down', 'garbage', 'redirect', 'huge'] as const) {
            fake.mode = mode;
            await expect(client.getMeetingInfo(creds(), 'room-1'), mode).rejects.toBeInstanceOf(BbbUnavailableError);
        }
    });

    it('treats a dropped connection as unavailable, even though the meeting was created', async () => {
        fake.mode = 'drop-after-create';
        await expect(client.createMeeting(creds(), create())).rejects.toBeInstanceOf(BbbUnavailableError);
        expect(fake.meetings.has('room-1')).toBe(true);
    });

    it('treats an unreachable host as unavailable and never puts the URL or secret in the error', async () => {
        const err = await client
            .createMeeting({ ...creds(), apiUrl: 'http://127.0.0.1:1/bigbluebutton/api' }, create())
            .catch((e: Error) => e);
        expect(err).toBeInstanceOf(BbbUnavailableError);
        expect((err as Error).message).not.toContain('127.0.0.1');
        expect((err as Error).message).not.toContain(SECRET);
    });
});
