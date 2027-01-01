import { describe, expect, it } from 'vitest';

import { validateReason, validateZoneInput } from '../dispatch-zone-validation';

const base = { zoneCode: 'delhi-central', pincodeAllowlist: ['110002', '110001'], reason: 'pilot launch' };
const bad = (patch: Record<string, unknown>) => {
    const r = validateZoneInput({ ...base, ...patch } as never);
    return r.ok ? [] : r.fields;
};

describe('validateZoneInput (plan section 2 limits)', () => {
    it('accepts a minimal input, fills defaults and stores pincodes sorted', () => {
        const r = validateZoneInput(base as never);
        expect(r).toMatchObject({ ok: true, value: { zoneCode: 'delhi-central', pincodeAllowlist: ['110001', '110002'], maxDistanceKm: 7, acceptanceWindowMinutes: 10, maxDeliveryAttempts: 2, maxPinAccuracyM: null } });
    });

    it.each([
        ['zoneCode too short', { zoneCode: 'ab' }, 'zoneCode'],
        ['zoneCode with capitals', { zoneCode: 'Delhi' }, 'zoneCode'],
        ['zoneCode with underscore', { zoneCode: 'del_hi' }, 'zoneCode'],
        ['zoneCode starting with a hyphen', { zoneCode: '-delhi' }, 'zoneCode'],
        ['zoneCode of 65 characters', { zoneCode: 'a'.repeat(65) }, 'zoneCode'],
        ['empty allowlist', { pincodeAllowlist: [] }, 'pincodeAllowlist'],
        ['pincode with five digits', { pincodeAllowlist: ['11000'] }, 'pincodeAllowlist'],
        ['pincode starting with zero', { pincodeAllowlist: ['010001'] }, 'pincodeAllowlist'],
        ['duplicate pincodes', { pincodeAllowlist: ['110001', '110001'] }, 'pincodeAllowlist'],
        ['201 pincodes', { pincodeAllowlist: Array.from({ length: 201 }, (_, i) => String(100000 + i)) }, 'pincodeAllowlist'],
        ['distance above the platform cap', { maxDistanceKm: 8 }, 'maxDistanceKm'],
        ['distance zero', { maxDistanceKm: 0 }, 'maxDistanceKm'],
        ['fractional distance', { maxDistanceKm: 2.5 }, 'maxDistanceKm'],
        ['attempts above three', { maxDeliveryAttempts: 4 }, 'maxDeliveryAttempts'],
        ['attempts zero', { maxDeliveryAttempts: 0 }, 'maxDeliveryAttempts'],
        ['window above thirty', { acceptanceWindowMinutes: 31 }, 'acceptanceWindowMinutes'],
        ['window zero', { acceptanceWindowMinutes: 0 }, 'acceptanceWindowMinutes'],
        ['accuracy below ten', { maxPinAccuracyM: 9 }, 'maxPinAccuracyM'],
        ['accuracy above a thousand', { maxPinAccuracyM: 1001 }, 'maxPinAccuracyM'],
        ['blank reason', { reason: '   ' }, 'reason'],
        ['reason over 400 characters', { reason: 'x'.repeat(401) }, 'reason'],
    ])('refuses %s', (_name, patch, field) => {
        expect(bad(patch)).toContain(field);
    });

    it('accepts each limit exactly at its boundary', () => {
        const r = validateZoneInput({ ...base, maxDistanceKm: 1, acceptanceWindowMinutes: 30, maxDeliveryAttempts: 3, maxPinAccuracyM: 10, reason: 'x'.repeat(400) } as never);
        expect(r.ok).toBe(true);
        expect(validateZoneInput({ ...base, maxDistanceKm: 7, acceptanceWindowMinutes: 1, maxDeliveryAttempts: 1, maxPinAccuracyM: 1000 } as never).ok).toBe(true);
        expect(validateZoneInput({ ...base, zoneCode: 'abc' } as never).ok).toBe(true);
        expect(validateZoneInput({ ...base, zoneCode: 'a'.repeat(64) } as never).ok).toBe(true);
    });

    it('reports field names only, never a submitted value', () => {
        const r = validateZoneInput({ ...base, zoneCode: 'BAD VALUE 123', reason: 'secret-reason'.repeat(60) } as never);
        expect(JSON.stringify(r)).not.toMatch(/BAD VALUE|secret-reason/);
    });

    it('validateReason trims and bounds', () => {
        expect(validateReason('  ok  ')).toBe('ok');
        expect(validateReason('')).toBeNull();
        expect(validateReason(undefined)).toBeNull();
    });
});
