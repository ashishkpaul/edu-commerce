/**
 * PROVISIONAL provider answers to a dispatch-create call (versions `DISPATCH_RECEIPT_V1` and
 * `DISPATCH_REFUSAL_V1`), proved only against the fake driver. Final names and fields are frozen with the driver
 * platform later (ADR-017 open gates, DEC-106).
 *
 * **A receipt means the provider durably received and accepted the dispatch request** (DEC-106): it is what
 * will set `dispatchStatus = ACCEPTED`. It is NOT a rider accepting the delivery. It therefore has no rider,
 * assignment or tracking-link field, and a rider's acceptance never appears in this contract; that is a separate
 * assignment fact that arrives later and never changes `dispatchStatus` again.
 *
 * Dependency-free (see `index.ts`).
 */

export const DISPATCH_RECEIPT_CONTRACT_VERSION = 'DISPATCH_RECEIPT_V1';
export const DISPATCH_REFUSAL_CONTRACT_VERSION = 'DISPATCH_REFUSAL_V1';

export interface DispatchReceiptV1 {
    contractVersion: typeof DISPATCH_RECEIPT_CONTRACT_VERSION;
    /** Echo of the request's idempotency key; must equal the one that was sent. */
    dispatchRequestId: string;
    /** Provider's durable reference for this dispatch. */
    providerReference: string;
    /** ISO-8601 time the provider durably accepted the request. */
    receivedAt: string;
    /** True when this answer repeats an earlier identical request (idempotent replay). */
    duplicate: boolean;
}

/** Reasons a provider may refuse a request. Anything else is mapped to `UNKNOWN_REFUSAL` by the client. */
export const DISPATCH_REFUSAL_CODES = [
    'VALIDATION_FAILED',
    'IDEMPOTENCY_CONFLICT',
    'OUT_OF_RANGE',
    'NOT_SERVICEABLE',
    'UNAUTHORISED',
    'UNKNOWN_REFUSAL',
] as const;
export type DispatchRefusalCode = (typeof DISPATCH_REFUSAL_CODES)[number];

export interface DispatchRefusalV1 {
    contractVersion: typeof DISPATCH_REFUSAL_CONTRACT_VERSION;
    /** Echo of the request's idempotency key; must equal the one that was sent. */
    dispatchRequestId: string;
    code: DispatchRefusalCode;
}

const REF_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: 'MALFORMED' | 'ID_MISMATCH' };

/** Validates a receipt and checks it answers the request that was sent. Unknown extra fields are ignored. */
export function parseDispatchReceipt(raw: unknown, expectedDispatchRequestId: string): ParseResult<DispatchReceiptV1> {
    if (!isRecord(raw)) return { ok: false, reason: 'MALFORMED' };
    if (raw.contractVersion !== DISPATCH_RECEIPT_CONTRACT_VERSION) return { ok: false, reason: 'MALFORMED' };
    if (typeof raw.dispatchRequestId !== 'string' || !ID_PATTERN.test(raw.dispatchRequestId)) return { ok: false, reason: 'MALFORMED' };
    if (typeof raw.providerReference !== 'string' || !REF_PATTERN.test(raw.providerReference)) return { ok: false, reason: 'MALFORMED' };
    if (typeof raw.receivedAt !== 'string' || !ISO_PATTERN.test(raw.receivedAt) || Number.isNaN(Date.parse(raw.receivedAt))) return { ok: false, reason: 'MALFORMED' };
    if (typeof raw.duplicate !== 'boolean') return { ok: false, reason: 'MALFORMED' };
    if (raw.dispatchRequestId !== expectedDispatchRequestId) return { ok: false, reason: 'ID_MISMATCH' };
    return {
        ok: true,
        value: {
            contractVersion: DISPATCH_RECEIPT_CONTRACT_VERSION,
            dispatchRequestId: raw.dispatchRequestId,
            providerReference: raw.providerReference,
            receivedAt: raw.receivedAt,
            duplicate: raw.duplicate,
        },
    };
}

/**
 * Validates a refusal and checks it answers the request that was sent. A refusal must echo the request's
 * `dispatchRequestId`: a stated reason is only believable when it is bound to the request it refuses, so a missing
 * or malformed id is `MALFORMED` and a different one is `ID_MISMATCH`. An unknown code is kept as `UNKNOWN_REFUSAL`;
 * a wrong version is malformed.
 */
export function parseDispatchRefusal(raw: unknown, expectedDispatchRequestId: string): ParseResult<DispatchRefusalV1> {
    if (!isRecord(raw) || raw.contractVersion !== DISPATCH_REFUSAL_CONTRACT_VERSION) return { ok: false, reason: 'MALFORMED' };
    if (typeof raw.dispatchRequestId !== 'string' || !ID_PATTERN.test(raw.dispatchRequestId)) return { ok: false, reason: 'MALFORMED' };
    if (raw.dispatchRequestId !== expectedDispatchRequestId) return { ok: false, reason: 'ID_MISMATCH' };
    const code = (DISPATCH_REFUSAL_CODES as readonly unknown[]).includes(raw.code) ? (raw.code as DispatchRefusalCode) : 'UNKNOWN_REFUSAL';
    return { ok: true, value: { contractVersion: DISPATCH_REFUSAL_CONTRACT_VERSION, dispatchRequestId: raw.dispatchRequestId, code } };
}
