import { describe, expect, it } from 'vitest';

import { buildDispatchCreateRequest, BuildCreateRequestInput, normalisePhone } from '../eligibility/payload-builder';

const input = (over: Partial<BuildCreateRequestInput> = {}): BuildCreateRequestInput => ({
    dispatchRequestId: 'dr_0123456789abcdef',
    fulfillmentId: 7,
    orderId: 'T_12',
    pickup: { name: 'Shop Contact', phone: '+919876543210', addressLines: ['1 Test Street', 'Delhi'], pincode: '110001', latitude: 28.6139, longitude: 77.209 },
    drop: { fullName: 'Buyer One', streetLine1: '10 Buyer Road', streetLine2: 'Flat 4', city: 'Delhi', province: 'DL', postalCode: '110002', phoneNumber: '98765 00001' },
    dropCoordinate: { latitude: 28.6304, longitude: 77.2177, coordSource: 'BUYER_PIN' },
    itemCount: 3,
    acceptanceWindowMinutes: 10,
    maxDeliveryAttempts: 2,
    requestedAt: new Date('2026-12-30T10:00:00.000Z'),
    ...over,
});

describe('buildDispatchCreateRequest', () => {
    it('builds a valid DISPATCH_CREATE_V1 request from trusted facts', () => {
        const r = buildDispatchCreateRequest(input());
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.value).toMatchObject({
            contractVersion: 'DISPATCH_CREATE_V1',
            dispatchRequestId: 'dr_0123456789abcdef',
            fulfillmentId: '7',
            orderId: 'T_12',
            itemCount: 3,
            requestedAt: '2026-12-30T10:00:00.000Z',
            drop: { name: 'Buyer One', phone: '9876500001', pincode: '110002', coordSource: 'BUYER_PIN', addressLines: ['10 Buyer Road', 'Flat 4', 'Delhi', 'DL'] },
        });
    });

    it('normalises the separators people type in a phone number, and nothing else', () => {
        expect(normalisePhone('+91 98765-00001')).toBe('+919876500001');
        expect(normalisePhone('(022) 1234.5678')).toBe('02212345678');
        expect(normalisePhone(null)).toBe('');
        expect(normalisePhone('12ab34')).toBe('12ab34'); // left for the contract validator to refuse
    });

    it('drops empty and whitespace-only address parts', () => {
        const r = buildDispatchCreateRequest(input({ drop: { fullName: ' Buyer ', streetLine1: '10 Road', streetLine2: '   ', city: 'Delhi', province: null, postalCode: '110002', phoneNumber: '9876500001' } }));
        expect(r.ok && r.value.drop.addressLines).toEqual(['10 Road', 'Delhi']);
        expect(r.ok && r.value.drop.name).toBe('Buyer');
    });

    const bad: Array<[string, Partial<BuildCreateRequestInput>, string]> = [
        ['no buyer name', { drop: { fullName: '', streetLine1: '10 Road', city: 'Delhi', postalCode: '110002', phoneNumber: '9876500001' } }, 'drop.name'],
        ['no buyer phone', { drop: { fullName: 'B', streetLine1: '10 Road', city: 'Delhi', postalCode: '110002' } }, 'drop.phone'],
        ['a malformed buyer phone', { drop: { fullName: 'B', streetLine1: '10 Road', city: 'Delhi', postalCode: '110002', phoneNumber: '12ab' } }, 'drop.phone'],
        ['no address', { drop: { fullName: 'B', postalCode: '110002', phoneNumber: '9876500001' } }, 'drop.addressLines'],
        ['a bad drop pincode', { drop: { fullName: 'B', streetLine1: '10 Road', postalCode: '12', phoneNumber: '9876500001' } }, 'drop.pincode'],
        ['a zero item count', { itemCount: 0 }, 'itemCount'],
        ['an out-of-range acceptance window', { acceptanceWindowMinutes: 0 }, 'acceptanceWindowMinutes'],
        ['too many delivery attempts', { maxDeliveryAttempts: 9 }, 'maxDeliveryAttempts'],
    ];
    for (const [name, over, field] of bad) {
        it(`refuses ${name}, naming the field and never the value`, () => {
            const r = buildDispatchCreateRequest(input(over));
            expect(r.ok).toBe(false);
            if (r.ok) return;
            expect(r.errors.some(e => e.startsWith(`${field}:`)), r.errors.join(' | ')).toBe(true);
            expect(r.errors.join(' ')).not.toMatch(/Buyer|9876|12ab|110002|10 Road/);
        });
    }

    it('forwards nothing outside the contract, even if the inputs carry extra properties', () => {
        const extra = input() as unknown as Record<string, any>;
        extra.drop = { ...extra.drop, email: 'b@example.invalid', company: 'Acme' };
        extra.pickup = { ...extra.pickup, secret: 'x', landmark: 'near the temple' };
        const r = buildDispatchCreateRequest(extra as never);
        expect(r.ok).toBe(true);
        expect(JSON.stringify(r.ok && r.value)).not.toMatch(/b@example|Acme|secret|near the temple/);
    });
});
