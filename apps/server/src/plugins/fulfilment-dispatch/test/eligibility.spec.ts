import { describe, expect, it } from 'vitest';

import {
    decideEligibility,
    distanceMetres,
    ELIGIBILITY_MESSAGES,
    ELIGIBILITY_REASONS,
    EligibilityInput,
    EligibilityReason,
    HARD_MAX_DISTANCE_KM,
} from '../eligibility/eligibility';

const SHOP = { latitude: 28.6139, longitude: 77.209 };
const pickup = { name: 'Shop', phone: '+919876543210', addressLines: ['1 Test Street'], pincode: '110001', ...SHOP };
const zone = { zoneCode: 'z1', pincodeAllowlist: ['110001', '110002'], maxDistanceKm: 7, acceptanceWindowMinutes: 10, maxDeliveryAttempts: 2 };
const active = { optedInAt: new Date(), approvedAt: new Date(), suspendedAt: null };
const NEAR = { latitude: 28.6304, longitude: 77.2177 }; // about 2 km
const FAR = { latitude: 28.7041, longitude: 77.1025 }; // about 13 km

/** An input that passes every check. Each test breaks exactly one thing. */
const eligible = (over: Partial<EligibilityInput> = {}): EligibilityInput => ({
    dispatchEnabled: true,
    channelIsSeller: true,
    orderCount: 1,
    shippingMethodMapped: true,
    enabledZones: [zone],
    enrolment: active,
    pickup,
    dropPincode: '110002',
    dropCoordinate: NEAR,
    ...over,
});
const reasonOf = (input: EligibilityInput) => {
    const d = decideEligibility(input);
    return d.ok ? 'OK' : d.reason;
};

describe('decideEligibility (PR C2a decision table)', () => {
    it('passes an eligible request and reports the zone, the cap applied and the distance', () => {
        const d = decideEligibility(eligible());
        expect(d.ok).toBe(true);
        if (d.ok) {
            expect(d.zone.zoneCode).toBe('z1');
            expect(d.effectiveMaxDistanceKm).toBe(7);
            expect(d.distanceMetres).toBeGreaterThan(1500);
            expect(d.distanceMetres).toBeLessThan(3000);
        }
    });

    const refusals: Array<[string, Partial<EligibilityInput>, EligibilityReason]> = [
        ['the global switch is off', { dispatchEnabled: false }, 'DISPATCH_DISABLED'],
        ['the Channel is not a seller shop', { channelIsSeller: false }, 'NOT_A_SELLER_CHANNEL'],
        ['no order', { orderCount: 0 }, 'SINGLE_ORDER_REQUIRED'],
        ['two orders', { orderCount: 2 }, 'SINGLE_ORDER_REQUIRED'],
        ['the order shipping method is not mapped to local-hub', { shippingMethodMapped: false }, 'SHIPPING_METHOD_NOT_MAPPED'],
        ['no enabled zone', { enabledZones: [] }, 'NO_ENABLED_ZONE'],
        ['no enrolment row', { enrolment: null }, 'NOT_OPTED_IN'],
        ['approved but never opted in', { enrolment: { optedInAt: null, approvedAt: new Date(), suspendedAt: null } }, 'NOT_OPTED_IN'],
        ['opted in but not approved', { enrolment: { optedInAt: new Date(), approvedAt: null, suspendedAt: null } }, 'NOT_APPROVED'],
        ['suspended', { enrolment: { ...active, suspendedAt: new Date() } }, 'SUSPENDED'],
        ['no pickup point', { pickup: null }, 'PICKUP_INCOMPLETE'],
        ['pickup pincode off the allowlist', { pickup: { ...pickup, pincode: '560001' } }, 'PICKUP_PINCODE_NOT_ALLOWED'],
        ['drop pincode off the allowlist', { dropPincode: '400001' }, 'DROP_PINCODE_NOT_ALLOWED'],
        ['no drop pincode', { dropPincode: null }, 'DROP_PINCODE_NOT_ALLOWED'],
        [
            'pincodes allowed only by different zones',
            { enabledZones: [{ ...zone, zoneCode: 'a', pincodeAllowlist: ['110001'] }, { ...zone, zoneCode: 'b', pincodeAllowlist: ['110002'] }] },
            'PINCODES_IN_DIFFERENT_ZONES',
        ],
        ['no drop coordinate', { dropCoordinate: null }, 'COORDINATES_MISSING'],
        ['a NaN coordinate', { dropCoordinate: { latitude: Number.NaN, longitude: 77 } }, 'COORDINATES_MISSING'],
        ['a latitude out of range', { dropCoordinate: { latitude: 91, longitude: 77 } }, 'COORDINATES_MISSING'],
        ['a longitude out of range', { dropCoordinate: { latitude: 28, longitude: 181 } }, 'COORDINATES_MISSING'],
        ['a trip over the cap', { dropCoordinate: FAR }, 'OUT_OF_RANGE'],
    ];
    for (const [name, over, reason] of refusals) {
        it(`refuses with ${reason} when ${name}`, () => {
            expect(reasonOf(eligible(over))).toBe(reason);
        });
    }

    it('checks run cheapest first: with several problems the earliest check in the list is reported', () => {
        const everythingWrong = eligible({
            dispatchEnabled: false,
            channelIsSeller: false,
            orderCount: 3,
            shippingMethodMapped: false,
            enabledZones: [],
            enrolment: null,
            pickup: null,
            dropPincode: null,
            dropCoordinate: null,
        });
        expect(reasonOf(everythingWrong)).toBe('DISPATCH_DISABLED');
        expect(reasonOf({ ...everythingWrong, dispatchEnabled: true })).toBe('NOT_A_SELLER_CHANNEL');
        expect(reasonOf({ ...everythingWrong, dispatchEnabled: true, channelIsSeller: true })).toBe('SINGLE_ORDER_REQUIRED');
        expect(reasonOf({ ...everythingWrong, dispatchEnabled: true, channelIsSeller: true, orderCount: 1 })).toBe('SHIPPING_METHOD_NOT_MAPPED');
        expect(reasonOf({ ...everythingWrong, dispatchEnabled: true, channelIsSeller: true, orderCount: 1, shippingMethodMapped: true })).toBe('NO_ENABLED_ZONE');
        expect(reasonOf(eligible({ enrolment: null, pickup: null, dropCoordinate: null }))).toBe('NOT_OPTED_IN');
        expect(reasonOf(eligible({ pickup: null, dropCoordinate: null }))).toBe('PICKUP_INCOMPLETE');
        expect(reasonOf(eligible({ dropPincode: '400001', dropCoordinate: null }))).toBe('DROP_PINCODE_NOT_ALLOWED');
        expect(reasonOf(eligible({ dropCoordinate: null }))).toBe('COORDINATES_MISSING');
    });

    it('a suspended seller is reported as suspended even if it never finished enrolling', () => {
        expect(reasonOf(eligible({ enrolment: { optedInAt: null, approvedAt: null, suspendedAt: new Date() } }))).toBe('SUSPENDED');
    });

    describe('the distance cap', () => {
        const at = (km: number) => ({ latitude: SHOP.latitude + km / 111.19, longitude: SHOP.longitude });
        it('the platform ceiling is 7 km', () => {
            expect(HARD_MAX_DISTANCE_KM).toBe(7);
        });
        it('allows a trip just inside the cap and refuses one just outside it', () => {
            expect(reasonOf(eligible({ dropCoordinate: at(6.9) }))).toBe('OK');
            expect(reasonOf(eligible({ dropCoordinate: at(7.1) }))).toBe('OUT_OF_RANGE');
        });
        it('a zone may lower the cap', () => {
            const tight = [{ ...zone, maxDistanceKm: 1 }];
            expect(reasonOf(eligible({ enabledZones: tight, dropCoordinate: at(0.9) }))).toBe('OK');
            expect(reasonOf(eligible({ enabledZones: tight, dropCoordinate: at(1.1) }))).toBe('OUT_OF_RANGE');
            const d = decideEligibility(eligible({ enabledZones: tight, dropCoordinate: at(0.5) }));
            expect(d.ok && d.effectiveMaxDistanceKm).toBe(1);
        });
        it('a zone can never raise it above 7 km', () => {
            const loose = [{ ...zone, maxDistanceKm: 50 }];
            expect(reasonOf(eligible({ enabledZones: loose, dropCoordinate: at(7.5) }))).toBe('OUT_OF_RANGE');
            const d = decideEligibility(eligible({ enabledZones: loose, dropCoordinate: at(5) }));
            expect(d.ok && d.effectiveMaxDistanceKm).toBe(7);
        });
        it('the drop and the shop at the same point is a zero-distance trip, allowed', () => {
            const d = decideEligibility(eligible({ dropCoordinate: SHOP }));
            expect(d.ok && d.distanceMetres).toBe(0);
        });
    });

    it('with several enabled zones the first one (in the order given) that allows both pincodes is used', () => {
        const zones = [
            { ...zone, zoneCode: 'a', pincodeAllowlist: ['999999'] },
            { ...zone, zoneCode: 'b', pincodeAllowlist: ['110001', '110002'], acceptanceWindowMinutes: 15 },
            { ...zone, zoneCode: 'c', pincodeAllowlist: ['110001', '110002'] },
        ];
        const d = decideEligibility(eligible({ enabledZones: zones }));
        expect(d.ok && d.zone.zoneCode).toBe('b');
    });
});

describe('distanceMetres', () => {
    it('matches a known pair: one degree of latitude is about 111.2 km', () => {
        const d = distanceMetres({ latitude: 10, longitude: 20 }, { latitude: 11, longitude: 20 });
        expect(d).toBeGreaterThan(111_000);
        expect(d).toBeLessThan(111_400);
    });
    it('is symmetric and zero for the same point', () => {
        expect(distanceMetres(SHOP, NEAR)).toBe(distanceMetres(NEAR, SHOP));
        expect(distanceMetres(SHOP, SHOP)).toBe(0);
    });
});

describe('eligibility messages', () => {
    it('has a message for every reason, and none carries personal or location data or an internal code', () => {
        for (const reason of ELIGIBILITY_REASONS) {
            const message = ELIGIBILITY_MESSAGES[reason];
            expect(message, reason).toBeTruthy();
            expect(message, reason).not.toMatch(/\d{4,}/); // no pincode, phone or coordinate
            expect(message, reason).not.toMatch(/[A-Z]{3,}_[A-Z_]{3,}/); // no internal reason code
            expect(message, reason).not.toMatch(/@/);
        }
        expect(Object.keys(ELIGIBILITY_MESSAGES).sort()).toEqual([...ELIGIBILITY_REASONS].sort());
    });
});
