import { describe, expect, it } from 'vitest';

import { bbbChecksum, buildBbbQuery, signedBbbUrl } from '../client/bbb-checksum';
import { BbbMalformedResponseError, asBool, asInt, parseBbbResponse } from '../client/bbb-xml';

describe('BBB checksum', () => {
    // The worked example in the BBB API reference: the SHA-1 of `create` + query + shared secret.
    it('matches the example in the BBB API reference', () => {
        const query = 'name=Test+Meeting&meetingID=abc123&attendeePW=111222&moderatorPW=333444';
        expect(bbbChecksum('create', query, '639259d4-9dd8-4b25-bf01-95f9567eaf4b', 'sha1')).toBe(
            '1fcbb0c4fc1f039f73aa6d697d2db9ba7f803f17',
        );
    });

    it('supports sha256 and sha512 with the same input', () => {
        const q = 'meetingID=abc';
        const sha256 = bbbChecksum('end', q, 's'.repeat(20), 'sha256');
        const sha512 = bbbChecksum('end', q, 's'.repeat(20), 'sha512');
        expect(sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(sha512).toMatch(/^[0-9a-f]{128}$/);
        expect(sha256).not.toBe(bbbChecksum('end', q, 'other'.repeat(4), 'sha256'));
    });

    it('encodes spaces as + and other characters as percent escapes, keeping order and dropping undefined', () => {
        expect(buildBbbQuery({ name: 'A B&C', meetingID: 'id-1', skipped: undefined, record: false, duration: 52 })).toBe(
            'name=A+B%26C&meetingID=id-1&record=false&duration=52',
        );
    });

    it('rejects control characters in names and values', () => {
        expect(() => buildBbbQuery({ name: 'bad\u0000value' })).toThrow('control characters');
        expect(() => buildBbbQuery({ 'bad\nkey': 'x' })).toThrow('control characters');
    });

    it('signs exactly the query it sends', () => {
        const url = signedBbbUrl('https://bbb.example.com/bigbluebutton/api', 'create', { name: 'Room', meetingID: 'm1' }, 'secret-secret-secret', 'sha256');
        const [base, query] = url.split('?');
        expect(base).toBe('https://bbb.example.com/bigbluebutton/api/create');
        const [unsigned, checksum] = query.split('&checksum=');
        expect(unsigned).toBe('name=Room&meetingID=m1');
        expect(checksum).toBe(bbbChecksum('create', unsigned, 'secret-secret-secret', 'sha256'));
    });
});

describe('BBB XML parsing', () => {
    it('reads a success response and keeps ids as text', () => {
        const r = parseBbbResponse('<response><returncode>SUCCESS</returncode><meetingID>00123</meetingID><internalMeetingID>abc-1</internalMeetingID></response>');
        expect(r.returncode).toBe('SUCCESS');
        expect(r.body.meetingID).toBe('00123');
    });

    it('reads a failure with its message key', () => {
        const r = parseBbbResponse('<response><returncode>FAILED</returncode><messageKey>notFound</messageKey><message>No such meeting</message></response>');
        expect(r).toMatchObject({ returncode: 'FAILED', messageKey: 'notFound', message: 'No such meeting' });
    });

    it('always returns attendees as a list, even for one', () => {
        const r = parseBbbResponse('<response><returncode>SUCCESS</returncode><attendees><attendee><userID>u1</userID><role>MODERATOR</role></attendee></attendees></response>');
        expect(((r.body.attendees as { attendee: unknown[] }).attendee)).toHaveLength(1);
    });

    it('rejects anything that is not a BBB response', () => {
        for (const bad of ['', 'not xml', '<html></html>', '<response></response>', '<response><returncode>MAYBE</returncode></response>']) {
            expect(() => parseBbbResponse(bad), bad).toThrow(BbbMalformedResponseError);
        }
    });

    it('refuses a document with a DOCTYPE, so no entity can be declared or fetched', () => {
        const xxe = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><response><returncode>SUCCESS</returncode><message>&x;</message></response>';
        expect(() => parseBbbResponse(xxe)).toThrow(BbbMalformedResponseError);
    });

    it('asBool and asInt are strict', () => {
        expect(asBool('true')).toBe(true);
        expect(asBool('TRUE')).toBe(true);
        expect(asBool('false')).toBe(false);
        expect(asBool(undefined)).toBe(false);
        expect(asInt('42')).toBe(42);
        expect(asInt('4.2')).toBeUndefined();
        expect(asInt('abc')).toBeUndefined();
        expect(asInt(undefined)).toBeUndefined();
    });
});
