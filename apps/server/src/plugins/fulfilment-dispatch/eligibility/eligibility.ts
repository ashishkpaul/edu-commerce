import type { PickupPointView } from '../../fulfilment-contracts';

/**
 * The pure eligibility decision for a platform-dispatched Fulfillment (ADR-017 section 8 items 1 to 3, DEC-101
 * Amendment 1). No database, no framework, no clock: the service gathers the facts and this function decides, so
 * the whole decision table is unit-testable.
 *
 * Checks run cheapest first and stop at the first failure. The reasons are stable codes. A message built from one
 * never contains a name, phone, address or coordinate.
 */

/** Platform-wide ceiling on a trip (ADR-017 section 8 item 1): a zone may lower it, never raise it. */
export const HARD_MAX_DISTANCE_KM = 7;

export const ELIGIBILITY_REASONS = [
    'DISPATCH_DISABLED',
    'NOT_A_SELLER_CHANNEL',
    'SINGLE_ORDER_REQUIRED',
    'SHIPPING_METHOD_NOT_MAPPED',
    'NO_ENABLED_ZONE',
    'NOT_OPTED_IN',
    'NOT_APPROVED',
    'SUSPENDED',
    'PICKUP_INCOMPLETE',
    'PICKUP_PINCODE_NOT_ALLOWED',
    'DROP_PINCODE_NOT_ALLOWED',
    'PINCODES_IN_DIFFERENT_ZONES',
    'COORDINATES_MISSING',
    'OUT_OF_RANGE',
    'PAYLOAD_INVALID',
] as const;
export type EligibilityReason = (typeof ELIGIBILITY_REASONS)[number];

/** Shown to the seller when creation is refused. Plain language, no personal data, no internal detail. */
export const ELIGIBILITY_MESSAGES: Record<EligibilityReason, string> = {
    DISPATCH_DISABLED: 'Local hub delivery is not available yet. Choose another fulfilment method.',
    NOT_A_SELLER_CHANNEL: 'Local hub delivery can only be arranged from a seller shop. Switch to the seller Channel.',
    SINGLE_ORDER_REQUIRED: 'Local hub delivery can only be arranged for the items of one order at a time.',
    SHIPPING_METHOD_NOT_MAPPED:
        'This order was not placed with a local hub delivery option. Choose another fulfilment method.',
    NO_ENABLED_ZONE: 'Local hub delivery is not switched on for your shop. Choose another fulfilment method.',
    NOT_OPTED_IN: 'Your shop has not opted in to local hub delivery. Choose another fulfilment method.',
    NOT_APPROVED: 'Your shop has not yet been approved for local hub delivery. Choose another fulfilment method.',
    SUSPENDED: 'Local hub delivery is paused for your shop. Choose another fulfilment method.',
    PICKUP_INCOMPLETE:
        'Your pickup profile is incomplete for local hub delivery. Complete it, including the shop location, or choose another fulfilment method.',
    PICKUP_PINCODE_NOT_ALLOWED: 'Your shop is outside the local hub delivery area. Choose another fulfilment method.',
    DROP_PINCODE_NOT_ALLOWED: 'This delivery address is outside the local hub delivery area. Choose another fulfilment method.',
    PINCODES_IN_DIFFERENT_ZONES: 'This delivery is outside the local hub delivery area. Choose another fulfilment method.',
    COORDINATES_MISSING:
        'The delivery location for this order is not available, so local hub delivery cannot be used. Choose another fulfilment method.',
    OUT_OF_RANGE: 'This delivery is too far for local hub delivery. Choose another fulfilment method.',
    PAYLOAD_INVALID:
        'Some contact or address details for this order are not valid for local hub delivery. Choose another fulfilment method.',
};

export interface EligibilityZone {
    zoneCode: string;
    pincodeAllowlist: string[];
    maxDistanceKm: number;
    acceptanceWindowMinutes: number;
    maxDeliveryAttempts: number;
}

export interface EligibilityEnrolment {
    optedInAt: Date | null;
    approvedAt: Date | null;
    suspendedAt: Date | null;
}

export interface EligibilityDropCoordinate {
    latitude: number;
    longitude: number;
}

export interface EligibilityInput {
    /** The global dispatch switch. */
    dispatchEnabled: boolean;
    /** True only for a seller Channel (not the default Channel). */
    channelIsSeller: boolean;
    orderCount: number;
    /**
     * True only when the Order has at least one shipping line and every shipping line uses a ShippingMethod whose
     * fulfilment handler is this provider's (ADR-017 section 8 item 1). Read-only: it never changes a method, a
     * line or a price.
     */
    shippingMethodMapped: boolean;
    /** The zones of this Channel and provider that are switched on, in a stable order. */
    enabledZones: EligibilityZone[];
    enrolment: EligibilityEnrolment | null;
    pickup: PickupPointView | null;
    dropPincode: string | null;
    dropCoordinate: EligibilityDropCoordinate | null;
}

export type EligibilityDecision =
    | {
          ok: true;
          zone: EligibilityZone;
          /** The cap applied: the smaller of the zone's value and `HARD_MAX_DISTANCE_KM`. */
          effectiveMaxDistanceKm: number;
          distanceMetres: number;
      }
    | { ok: false; reason: EligibilityReason };

function validCoordinate(c: EligibilityDropCoordinate | null): c is EligibilityDropCoordinate {
    return (
        c !== null &&
        typeof c.latitude === 'number' &&
        typeof c.longitude === 'number' &&
        Number.isFinite(c.latitude) &&
        Number.isFinite(c.longitude) &&
        c.latitude >= -90 &&
        c.latitude <= 90 &&
        c.longitude >= -180 &&
        c.longitude <= 180
    );
}

/** Great-circle distance in metres (haversine). Straight-line, as ADR-017 section 8 item 1 specifies. */
export function distanceMetres(a: EligibilityDropCoordinate, b: EligibilityDropCoordinate): number {
    const R = 6_371_000;
    const rad = (d: number) => (d * Math.PI) / 180;
    const dLat = rad(b.latitude - a.latitude);
    const dLng = rad(b.longitude - a.longitude);
    const h =
        Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

export function decideEligibility(input: EligibilityInput): EligibilityDecision {
    const fail = (reason: EligibilityReason): EligibilityDecision => ({ ok: false, reason });

    if (!input.dispatchEnabled) return fail('DISPATCH_DISABLED');
    if (!input.channelIsSeller) return fail('NOT_A_SELLER_CHANNEL');
    if (input.orderCount !== 1) return fail('SINGLE_ORDER_REQUIRED');
    if (!input.shippingMethodMapped) return fail('SHIPPING_METHOD_NOT_MAPPED');
    if (input.enabledZones.length === 0) return fail('NO_ENABLED_ZONE');

    const enrolment = input.enrolment;
    if (enrolment?.suspendedAt) return fail('SUSPENDED');
    if (!enrolment || !enrolment.optedInAt) return fail('NOT_OPTED_IN');
    if (!enrolment.approvedAt) return fail('NOT_APPROVED');

    if (!input.pickup) return fail('PICKUP_INCOMPLETE');

    const pickupPincode = input.pickup.pincode;
    const dropPincode = input.dropPincode;
    const pickupAnywhere = input.enabledZones.some(z => z.pincodeAllowlist.includes(pickupPincode));
    const dropAnywhere = dropPincode !== null && input.enabledZones.some(z => z.pincodeAllowlist.includes(dropPincode));
    if (!pickupAnywhere) return fail('PICKUP_PINCODE_NOT_ALLOWED');
    if (!dropAnywhere) return fail('DROP_PINCODE_NOT_ALLOWED');
    const zone = input.enabledZones.find(
        z => z.pincodeAllowlist.includes(pickupPincode) && z.pincodeAllowlist.includes(dropPincode as string),
    );
    if (!zone) return fail('PINCODES_IN_DIFFERENT_ZONES');

    if (!validCoordinate(input.dropCoordinate)) return fail('COORDINATES_MISSING');

    const effectiveMaxDistanceKm = Math.min(zone.maxDistanceKm, HARD_MAX_DISTANCE_KM);
    const metres = distanceMetres(input.pickup, input.dropCoordinate);
    if (metres > effectiveMaxDistanceKm * 1000) return fail('OUT_OF_RANGE');

    return { ok: true, zone, effectiveMaxDistanceKm, distanceMetres: metres };
}
