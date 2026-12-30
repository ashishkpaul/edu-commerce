import { describe, expect, it } from 'vitest';

import {
    DISPATCH_RECEIPT_CONTRACT_VERSION,
    DISPATCH_REFUSAL_CONTRACT_VERSION,
    parseDispatchReceipt,
    parseDispatchRefusal,
    validateDispatchCreateRequest,
} from '../../fulfilment-contracts';
import { validRequest } from './dispatch-fixtures';

const receipt = (over: Record<string, unknown> = {}) => ({
    contractVersion: DISPATCH_RECEIPT_CONTRACT_VERSION,
    dispatchRequestId: 'dr_0123456789abcdef',
    providerReference: 'FAKE-DRV-1',
    receivedAt: '2026-12-30T10:00:01.000Z',
    duplicate: false,
    ...over,
});

describe('dispatch create request contract (provisional)', () => {
    it('accepts a complete request', () => {
        expect(validateDispatchCreateRequest(validRequest()).ok).toBe(true);
    });

    it.each([
        ['not an object', null],
        ['an array', []],
        ['a string', 'x'],
    ])('rejects %s', (_label, input) => {
        expect(validateDispatchCreateRequest(input).ok).toBe(false);
    });

    it.each([
        ['wrong contract version', { contractVersion: 'DISPATCH_CREATE_V2' }, 'contractVersion'],
        ['short id', { dispatchRequestId: 'short' }, 'dispatchRequestId'],
        ['id with a space', { dispatchRequestId: 'dr 0123456789' }, 'dispatchRequestId'],
        ['zero items', { itemCount: 0 }, 'itemCount'],
        ['fractional items', { itemCount: 1.5 }, 'itemCount'],
        ['four attempts', { maxDeliveryAttempts: 4 }, 'maxDeliveryAttempts'],
        ['zero attempts', { maxDeliveryAttempts: 0 }, 'maxDeliveryAttempts'],
        ['zero window', { acceptanceWindowMinutes: 0 }, 'acceptanceWindowMinutes'],
        ['local time', { requestedAt: '2026-12-30T10:00:00+05:30' }, 'requestedAt'],
        ['impossible date', { requestedAt: '2026-13-45T10:00:00Z' }, 'requestedAt'],
    ])('rejects %s', (_label, over, field) => {
        const result = validateDispatchCreateRequest(validRequest(over as never));
        expect(result.ok).toBe(false);
        expect(!result.ok && result.errors.join('|')).toContain(field);
    });

    it('rejects a drop without a usable coordinate source, a bad pincode and out-of-range coordinates', () => {
        const base = validRequest();
        const cases: Array<[unknown, string]> = [
            [{ ...base, drop: { ...base.drop, coordSource: 'MISSING' } }, 'drop.coordSource'],
            [{ ...base, drop: { ...base.drop, coordSource: undefined } }, 'drop.coordSource'],
            [{ ...base, drop: { ...base.drop, pincode: '013611' } }, 'drop.pincode'],
            [{ ...base, pickup: { ...base.pickup, pincode: '12345' } }, 'pickup.pincode'],
            [{ ...base, pickup: { ...base.pickup, latitude: 91 } }, 'pickup.latitude'],
            [{ ...base, drop: { ...base.drop, longitude: Number.NaN } }, 'drop.longitude'],
            [{ ...base, drop: { ...base.drop, phone: 'call me' } }, 'drop.phone'],
            [{ ...base, drop: { ...base.drop, addressLines: [] } }, 'drop.addressLines'],
            [{ ...base, drop: { ...base.drop, addressLines: new Array(6).fill('x') } }, 'drop.addressLines'],
            [{ ...base, pickup: null }, 'pickup'],
        ];
        for (const [input, field] of cases) {
            const result = validateDispatchCreateRequest(input);
            expect(result.ok, field).toBe(false);
            expect(!result.ok && result.errors.join('|'), field).toContain(field);
        }
    });

    it('never repeats an input value in an error (the request carries personal data)', () => {
        const base = validRequest();
        const result = validateDispatchCreateRequest({
            ...base,
            pickup: { ...base.pickup, phone: 'PHONE-SENTINEL', name: '', pincode: 'PIN-SENTINEL' },
            drop: { ...base.drop, addressLines: ['ADDRESS-SENTINEL', ''], phone: 'DROP-PHONE-SENTINEL' },
            dispatchRequestId: 'ID SENTINEL',
        });
        expect(result.ok).toBe(false);
        const text = JSON.stringify(!result.ok && result.errors);
        for (const sentinel of ['PHONE-SENTINEL', 'PIN-SENTINEL', 'ADDRESS-SENTINEL', 'DROP-PHONE-SENTINEL', 'ID SENTINEL']) {
            expect(text).not.toContain(sentinel);
        }
    });
});

describe('dispatch receipt and refusal contracts (provisional)', () => {
    it('parses a receipt and checks it answers the request that was sent', () => {
        const ok = parseDispatchReceipt(receipt(), 'dr_0123456789abcdef');
        expect(ok.ok && ok.value.providerReference).toBe('FAKE-DRV-1');
        const mismatch = parseDispatchReceipt(receipt({ dispatchRequestId: 'dr_other_request_id' }), 'dr_0123456789abcdef');
        expect(mismatch).toEqual({ ok: false, reason: 'ID_MISMATCH' });
    });

    it.each([
        ['null', null],
        ['wrong version', receipt({ contractVersion: 'DISPATCH_RECEIPT_V9' })],
        ['no reference', receipt({ providerReference: undefined })],
        ['reference with spaces', receipt({ providerReference: 'a b' })],
        ['bad time', receipt({ receivedAt: 'yesterday' })],
        ['duplicate not boolean', receipt({ duplicate: 'no' })],
    ])('treats a receipt with %s as malformed', (_label, input) => {
        expect(parseDispatchReceipt(input, 'dr_0123456789abcdef')).toEqual({ ok: false, reason: 'MALFORMED' });
    });

    it('the validated value holds only approved fields: unknown top-level, pickup and drop properties are dropped, and it is a new object (never the input)', () => {
        const input = validRequest() as unknown as Record<string, any>;
        input.customerEmail = 'x@example.invalid';
        input.pickup.landlineNote = 'extra';
        input.drop.aadhaar = 'extra';
        const result = validateDispatchCreateRequest(input);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const json = JSON.stringify(result.value);
        for (const stray of ['customerEmail', 'landlineNote', 'aadhaar', 'x@example.invalid']) expect(json).not.toContain(stray);
        expect(result.value).not.toBe(input);
        expect(result.value.pickup).not.toBe(input.pickup);
        expect(result.value.drop.addressLines).not.toBe(input.drop.addressLines);
        expect(result.value).toEqual(validRequest());
    });

    it('a receipt carries no rider or assignment information, and rider fields in an answer are ignored (DEC-106)', () => {
        const parsed = parseDispatchReceipt(receipt({ riderName: 'Someone', assignedDriverId: 'd1', trackingUrl: 'https://x' }), 'dr_0123456789abcdef');
        expect(parsed.ok).toBe(true);
        expect(Object.keys(parsed.ok ? parsed.value : {}).sort()).toEqual(['contractVersion', 'dispatchRequestId', 'duplicate', 'providerReference', 'receivedAt']);
    });

    it('parses a refusal, mapping an unknown code to UNKNOWN_REFUSAL', () => {
        const id = 'dr_0123456789abcdef';
        const refusal = (over: Record<string, unknown> = {}) => ({ contractVersion: DISPATCH_REFUSAL_CONTRACT_VERSION, code: 'OUT_OF_RANGE', dispatchRequestId: id, ...over });
        const known = parseDispatchRefusal(refusal(), id);
        expect(known.ok && known.value.code).toBe('OUT_OF_RANGE');
        const unknown = parseDispatchRefusal(refusal({ code: 'SOMETHING_NEW' }), id);
        expect(unknown.ok && unknown.value.code).toBe('UNKNOWN_REFUSAL');
        expect(parseDispatchRefusal({ code: 'OUT_OF_RANGE', dispatchRequestId: id }, id).ok).toBe(false);
    });

    it('a refusal must echo the request id: missing or malformed is MALFORMED, another request\'s id is ID_MISMATCH', () => {
        const id = 'dr_0123456789abcdef';
        const refusal = (over: Record<string, unknown>) => ({ contractVersion: DISPATCH_REFUSAL_CONTRACT_VERSION, code: 'OUT_OF_RANGE', ...over });
        expect(parseDispatchRefusal(refusal({}), id)).toEqual({ ok: false, reason: 'MALFORMED' });
        expect(parseDispatchRefusal(refusal({ dispatchRequestId: 42 }), id)).toEqual({ ok: false, reason: 'MALFORMED' });
        expect(parseDispatchRefusal(refusal({ dispatchRequestId: 'x' }), id)).toEqual({ ok: false, reason: 'MALFORMED' });
        expect(parseDispatchRefusal(refusal({ dispatchRequestId: 'dr_ffffffffffffffff' }), id)).toEqual({ ok: false, reason: 'ID_MISMATCH' });
        expect(parseDispatchRefusal(refusal({ dispatchRequestId: id }), id).ok).toBe(true);
    });
});
