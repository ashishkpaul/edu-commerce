import {
    DISPATCH_CREATE_CONTRACT_VERSION,
    DispatchCoordSource,
    DispatchCreateRequestV1,
    PickupPointView,
    validateDispatchCreateRequest,
} from '../../fulfilment-contracts';

/** The parts of a buyer's shipping address dispatch uses. Mirrors Vendure's `OrderAddress`, without the import. */
export interface DropAddressInput {
    fullName?: string | null;
    streetLine1?: string | null;
    streetLine2?: string | null;
    city?: string | null;
    province?: string | null;
    postalCode?: string | null;
    phoneNumber?: string | null;
}

export interface DropCoordinateInput {
    latitude: number;
    longitude: number;
    coordSource: DispatchCoordSource;
}

export interface BuildCreateRequestInput {
    dispatchRequestId: string;
    fulfillmentId: string | number;
    orderId: string | number;
    pickup: PickupPointView;
    drop: DropAddressInput;
    dropCoordinate: DropCoordinateInput;
    itemCount: number;
    acceptanceWindowMinutes: number;
    maxDeliveryAttempts: number;
    requestedAt: Date;
}

export type BuildCreateRequestResult = { ok: true; value: DispatchCreateRequestV1 } | { ok: false; errors: string[] };

const clean = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, ' ').trim();

/** Strips the separators people type in a phone number. Anything else non-numeric is left for the validator to refuse. */
export function normalisePhone(phone: string | null | undefined): string {
    return (phone ?? '').replace(/[\s\-().]/g, '');
}

/**
 * Builds the provisional `DISPATCH_CREATE_V1` request (C1 contract) from already-trusted facts and runs it through
 * the contract validator. The result holds only approved fields, and the errors name fields, never values.
 * Pure: the same function builds the request at creation (to prove it is valid) and in the worker (PR C2b).
 */
export function buildDispatchCreateRequest(input: BuildCreateRequestInput): BuildCreateRequestResult {
    const drop = input.drop;
    const addressLines = [drop.streetLine1, drop.streetLine2, drop.city, drop.province].map(clean).filter(l => l.length > 0);
    const candidate = {
        contractVersion: DISPATCH_CREATE_CONTRACT_VERSION,
        dispatchRequestId: input.dispatchRequestId,
        fulfillmentId: String(input.fulfillmentId),
        orderId: String(input.orderId),
        pickup: {
            name: input.pickup.name,
            phone: input.pickup.phone,
            addressLines: input.pickup.addressLines,
            pincode: input.pickup.pincode,
            latitude: input.pickup.latitude,
            longitude: input.pickup.longitude,
        },
        drop: {
            name: clean(drop.fullName),
            phone: normalisePhone(drop.phoneNumber),
            addressLines,
            pincode: clean(drop.postalCode),
            latitude: input.dropCoordinate.latitude,
            longitude: input.dropCoordinate.longitude,
            coordSource: input.dropCoordinate.coordSource,
        },
        itemCount: input.itemCount,
        acceptanceWindowMinutes: input.acceptanceWindowMinutes,
        maxDeliveryAttempts: input.maxDeliveryAttempts,
        requestedAt: input.requestedAt.toISOString(),
    };
    const result = validateDispatchCreateRequest(candidate);
    return result.ok ? { ok: true, value: result.value } : { ok: false, errors: result.errors };
}
