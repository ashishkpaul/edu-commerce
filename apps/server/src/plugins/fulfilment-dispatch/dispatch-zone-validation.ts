import { HARD_MAX_DISTANCE_KM } from './eligibility/eligibility';

/**
 * Input rules for a dispatch zone (plan `DISPATCH-ZONE-ENROLMENT-API-PLAN.md` section 2). Pure functions: no
 * database, no Vendure. Invalid input is refused with field names only; a value is never echoed, clamped or repaired.
 * Pincodes are stored sorted so the audit hash does not depend on the order the operator typed them.
 */
export interface SaveDispatchZoneInput {
    channelId: string | number;
    zoneCode: string;
    pincodeAllowlist: string[];
    maxDistanceKm?: number | null;
    acceptanceWindowMinutes?: number | null;
    maxDeliveryAttempts?: number | null;
    maxPinAccuracyM?: number | null;
    reason: string;
}

export interface ValidZone {
    zoneCode: string;
    pincodeAllowlist: string[];
    maxDistanceKm: number;
    acceptanceWindowMinutes: number;
    maxDeliveryAttempts: number;
    maxPinAccuracyM: number | null;
    reason: string;
}

export const ZONE_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
export const PINCODE_PATTERN = /^[1-9][0-9]{5}$/;
export const MAX_PINCODES = 200;
export const MAX_REASON_LENGTH = 400;

export const ZONE_DEFAULTS = { maxDistanceKm: HARD_MAX_DISTANCE_KM, acceptanceWindowMinutes: 10, maxDeliveryAttempts: 2, maxPinAccuracyM: null } as const;

const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

export type ZoneValidation = { ok: true; value: ValidZone } | { ok: false; fields: string[] };

export function validateReason(reason: unknown): string | null {
    if (typeof reason !== 'string') return null;
    const trimmed = reason.trim();
    return trimmed.length >= 1 && trimmed.length <= MAX_REASON_LENGTH ? trimmed : null;
}

export function validateZoneInput(input: Partial<SaveDispatchZoneInput>): ZoneValidation {
    const fields: string[] = [];

    const zoneCode = typeof input.zoneCode === 'string' ? input.zoneCode : '';
    if (!ZONE_CODE_PATTERN.test(zoneCode)) fields.push('zoneCode');

    const pins = Array.isArray(input.pincodeAllowlist) ? input.pincodeAllowlist : null;
    let pincodes: string[] = [];
    if (!pins || pins.length < 1 || pins.length > MAX_PINCODES || pins.some(p => typeof p !== 'string' || !PINCODE_PATTERN.test(p))) {
        fields.push('pincodeAllowlist');
    } else {
        pincodes = [...new Set(pins)].sort();
        if (pincodes.length !== pins.length) fields.push('pincodeAllowlist'); // duplicates are refused, not merged
    }

    const maxDistanceKm = input.maxDistanceKm ?? ZONE_DEFAULTS.maxDistanceKm;
    if (!isInt(maxDistanceKm, 1, HARD_MAX_DISTANCE_KM)) fields.push('maxDistanceKm');
    const acceptanceWindowMinutes = input.acceptanceWindowMinutes ?? ZONE_DEFAULTS.acceptanceWindowMinutes;
    if (!isInt(acceptanceWindowMinutes, 1, 30)) fields.push('acceptanceWindowMinutes');
    const maxDeliveryAttempts = input.maxDeliveryAttempts ?? ZONE_DEFAULTS.maxDeliveryAttempts;
    if (!isInt(maxDeliveryAttempts, 1, 3)) fields.push('maxDeliveryAttempts');
    const maxPinAccuracyM = input.maxPinAccuracyM ?? null;
    if (maxPinAccuracyM !== null && !isInt(maxPinAccuracyM, 10, 1000)) fields.push('maxPinAccuracyM');

    const reason = validateReason(input.reason);
    if (reason === null) fields.push('reason');

    if (fields.length > 0) return { ok: false, fields };
    return {
        ok: true,
        value: {
            zoneCode,
            pincodeAllowlist: pincodes,
            maxDistanceKm: maxDistanceKm as number,
            acceptanceWindowMinutes: acceptanceWindowMinutes as number,
            maxDeliveryAttempts: maxDeliveryAttempts as number,
            maxPinAccuracyM,
            reason: reason as string,
        },
    };
}
