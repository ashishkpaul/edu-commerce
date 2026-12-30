import { DispatchCreateRequestV1, DispatchReceiptV1, DispatchRefusalCode } from '../../fulfilment-contracts';

/**
 * Provider-neutral interface for creating a dispatch (ADR-020 section 1). A provider never throws for an expected
 * failure: it returns an outcome the caller can act on, so the job (PR C2) decides retry versus fail from data
 * and not from error messages. Outcomes carry reason codes only: no URL, secret, header, response body or
 * personal data.
 */
export interface DispatchProvider {
    /** Provider handler code, for example `local-hub`. */
    readonly code: string;
    createDispatch(request: DispatchCreateRequestV1, options?: { signal?: AbortSignal }): Promise<DispatchCreateOutcome>;
}

/** Why a call failed in a way that may succeed if repeated with the same idempotency key. */
export type RetryableFailureReason = 'NETWORK' | 'TIMEOUT' | 'HTTP_5XX' | 'RATE_LIMITED' | 'REQUEST_TIMEOUT';

/** Why an answer cannot be trusted. Retrying will not help until configuration or the provider is fixed. */
export type UntrustedResponseReason =
    | 'BAD_SIGNATURE'
    | 'MISSING_SIGNATURE'
    | 'STALE_TIMESTAMP'
    | 'MALFORMED_RESPONSE'
    | 'ID_MISMATCH'
    | 'REDIRECT_REFUSED'
    | 'RESPONSE_TOO_LARGE'
    | 'UNEXPECTED_STATUS';

export type DispatchCreateOutcome =
    /** The provider durably received and accepted the request (DEC-106). Not a rider acceptance. */
    | { kind: 'RECEIVED'; receipt: DispatchReceiptV1 }
    /** The provider (or the request itself) says no. Not retryable. */
    | { kind: 'REFUSED'; code: DispatchRefusalCode | 'UNVERIFIED_REJECTION' }
    /** Safe to repeat the same request with the same idempotency key. */
    | { kind: 'RETRYABLE_FAILURE'; reason: RetryableFailureReason }
    /** Something answered, but it cannot be believed. Not retryable. */
    | { kind: 'UNTRUSTED_RESPONSE'; reason: UntrustedResponseReason }
    /** The request failed contract validation locally and was never sent. */
    | { kind: 'INVALID_REQUEST'; errors: string[] };
