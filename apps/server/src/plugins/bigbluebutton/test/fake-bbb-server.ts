import { createHash } from 'crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';

export type FakeBbbMode = 'ok' | 'refuse' | 'down' | 'drop-after-create' | 'garbage' | 'redirect' | 'huge';

/**
 * A stand-in for a BBB server that checks the checksum the way bbb-web does: the hash of
 * `callName + rawQueryWithoutChecksum + secret`. It records what it was asked, so tests can check the exact
 * parameters, and it can misbehave in the ways a real server does.
 */
export class FakeBbbServer {
    mode: FakeBbbMode = 'ok';
    readonly calls: Array<{ call: string; params: Record<string, string> }> = [];
    readonly meetings = new Map<string, { internalMeetingID: string; createTime: number; endTime?: number }>();
    private server!: Server;
    private seq = 0;

    constructor(
        readonly secret: string,
        readonly algorithm: 'sha1' | 'sha256' | 'sha512' = 'sha256',
    ) {}

    get apiUrl(): string {
        return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/bigbluebutton/api`;
    }

    reset(): void {
        this.mode = 'ok';
        this.calls.length = 0;
        this.meetings.clear();
        this.seq = 0;
    }

    /** The meeting ended on the server but is still queryable, with the end time BBB reports (ms). */
    markEnded(meetingID: string, endTime: number): void {
        const meeting = this.meetings.get(meetingID);
        if (meeting) meeting.endTime = endTime;
    }

    /** BBB cleaned the meeting up: it is no longer known. */
    forget(meetingID: string): void {
        this.meetings.delete(meetingID);
    }

    callsTo(name: string) {
        return this.calls.filter(c => c.call === name);
    }

    async start(): Promise<void> {
        this.server = createServer((req, res) => this.handle(req, res));
        await new Promise<void>(resolve => this.server.listen(0, '127.0.0.1', resolve));
    }

    async stop(): Promise<void> {
        this.server.closeAllConnections?.();
        await new Promise<void>(resolve => this.server.close(() => resolve()));
    }

    private xml(res: ServerResponse, body: string, status = 200) {
        res.writeHead(status, { 'content-type': 'text/xml' });
        res.end(`<response>${body}</response>`);
    }

    private fail(res: ServerResponse, key: string, message: string) {
        this.xml(res, `<returncode>FAILED</returncode><messageKey>${key}</messageKey><message>${message}</message>`);
    }

    private handle(req: IncomingMessage, res: ServerResponse) {
        const url = new URL(req.url ?? '/', 'http://x');
        const callName = url.pathname.replace(/^\/bigbluebutton\/api\//, '');
        const raw = url.search.replace(/^\?/, '');
        const parts = raw.split('&').filter(p => !p.startsWith('checksum='));
        const sent = /(?:^|&)checksum=([^&]*)/.exec(raw)?.[1];
        const expected = createHash(this.algorithm).update(`${callName}${parts.join('&')}${this.secret}`, 'utf8').digest('hex');
        if (sent !== expected) {
            return this.fail(res, 'checksumError', 'You did not pass the checksum security check');
        }
        const params: Record<string, string> = {};
        for (const [k, v] of new URLSearchParams(parts.join('&'))) params[k] = v;
        this.calls.push({ call: callName, params });

        if (this.mode === 'down') return this.xml(res, '', 503);
        if (this.mode === 'garbage') {
            res.writeHead(200, { 'content-type': 'text/html' });
            return void res.end('<html>not xml at all');
        }
        if (this.mode === 'redirect') {
            res.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' });
            return void res.end();
        }
        if (this.mode === 'huge') {
            res.writeHead(200, { 'content-type': 'text/xml' });
            return void res.end(`<response><returncode>SUCCESS</returncode><message>${'x'.repeat(1_200_000)}</message></response>`);
        }

        if (callName === 'create') {
            if (this.mode === 'refuse') return this.fail(res, 'invalidParameter', 'bad create');
            const id = params.meetingID;
            const existing = this.meetings.get(id);
            const meeting = existing ?? { internalMeetingID: `internal-${++this.seq}`, createTime: 1_700_000_000_000 + this.seq };
            this.meetings.set(id, meeting);
            if (this.mode === 'drop-after-create') {
                // The meeting exists on the server, but the answer never reaches the caller.
                return void req.socket.destroy();
            }
            const dup = existing ? '<messageKey>duplicateWarning</messageKey><message>This conference was already in existence.</message>' : '';
            return this.xml(res, `<returncode>SUCCESS</returncode><meetingID>${id}</meetingID><internalMeetingID>${meeting.internalMeetingID}</internalMeetingID><createTime>${meeting.createTime}</createTime>${dup}`);
        }
        if (callName === 'getMeetingInfo') {
            const meeting = this.meetings.get(params.meetingID);
            if (!meeting) return this.fail(res, 'notFound', 'A meeting with that ID does not exist');
            return this.xml(
                res,
                `<returncode>SUCCESS</returncode><meetingID>${params.meetingID}</meetingID><internalMeetingID>${meeting.internalMeetingID}</internalMeetingID><createTime>${meeting.createTime}</createTime><running>${meeting.endTime ? 'false' : 'true'}</running><participantCount>2</participantCount><moderatorCount>1</moderatorCount><startTime>1700000000000</startTime><endTime>${meeting.endTime ?? 0}</endTime><attendees><attendee><userID>u1</userID><fullName>Asha K</fullName><role>MODERATOR</role></attendee><attendee><userID>u2</userID><fullName>Ravi S</fullName><role>VIEWER</role></attendee></attendees>`,
            );
        }
        if (callName === 'end') {
            if (!this.meetings.has(params.meetingID)) return this.fail(res, 'notFound', 'A meeting with that ID does not exist');
            return this.xml(res, '<returncode>SUCCESS</returncode><messageKey>sentEndMeetingRequest</messageKey><message>A request to end the meeting was sent.</message>');
        }
        return this.fail(res, 'unknownCall', 'unknown');
    }
}
