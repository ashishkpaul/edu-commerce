import {
    DEFAULT_REVIEW_BODY_MAX_LENGTH,
    DEFAULT_REVIEW_MAX_PAGE_SIZE,
    DEFAULT_REVIEW_MIN_ATTENDED_SECONDS,
    DEFAULT_REVIEW_PAGE_SIZE,
    DEFAULT_REVIEW_REPLY_MAX_LENGTH,
    DEFAULT_REVIEW_REPORT_HIDE_THRESHOLD,
    DEFAULT_REVIEW_SUMMARY_CACHE_TTL_SECONDS,
    DEFAULT_REVIEW_TITLE_MAX_LENGTH,
    MANUAL_FULFILLMENT_HANDLER_CODE,
} from './constants';
import { DeliveryEvidenceLevel } from './review.types';

/** What happens to a Customer's reviews when the Customer is deleted. */
export type ReviewCustomerDeletionPolicy = 'ANONYMISE' | 'DELETE';

/**
 * Product classifications whose reviews rest on a delivered Fulfillment. `PREPAID_SERVICE` is not one of
 * them: it is proved by attending a session (DEC-076). `POSTPAID_SERVICE` uses the buyer-confirmed enquiry.
 */
export type FulfillmentBackedClassification = 'PHYSICAL_GOODS' | 'DIGITAL_DOWNLOAD';

const FULFILLMENT_BACKED_CLASSIFICATIONS: readonly FulfillmentBackedClassification[] = [
    'PHYSICAL_GOODS',
    'DIGITAL_DOWNLOAD',
];

export interface ReviewsPluginOptions {
    /**
     * Whether customers may submit or edit reviews (DEC-074 item 3, Task 13.6). Only the literal `true`
     * opens it; anything else, including no value, is closed, so a bad value can never loosen the rule.
     * While closed, `submitProductReview` and `updateProductReview` are refused with the stable code
     * `REVIEW_SUBMISSION_CLOSED`; reading, deleting, reporting and moderation are not affected.
     */
    submissionOpen?: boolean;
    /** Log a warning at startup when `submissionOpen` is true. The host sets it for production-like environments. */
    warnWhenSubmissionOpen?: boolean;
    /**
     * Classifications reviewable through a `Delivered` Fulfillment. Default `['PHYSICAL_GOODS']`.
     * `DIGITAL_DOWNLOAD` stays out until its completion rule is decided (its fulfillment handler records
     * no delivery evidence yet). `PREPAID_SERVICE` is always attendance-based and `POSTPAID_SERVICE`
     * always uses the buyer-confirmed enquiry, so neither is listed.
     */
    fulfillmentBackedClassifications?: FulfillmentBackedClassification[];
    /**
     * Lowest accepted delivery evidence per fulfillment handler code (ADR-017 section 5).
     * Default: the manual lane accepts `SELLER_REPORTED`, the local hub needs `VERIFIED_HANDOVER`.
     */
    minimumEvidenceByHandler?: Record<string, DeliveryEvidenceLevel>;
    /** Lowest accepted evidence for a handler that is not listed above. Default `CARRIER_REPORTED`. */
    providerMinimumEvidence?: DeliveryEvidenceLevel;
    /**
     * Seconds a buyer must have attended live sessions of a prepaid service order line before reviewing it
     * (summed over the line's sessions). Default 600, proposed in DEC-076.
     */
    minimumAttendedSeconds?: number;
    /**
     * `ANONYMISE` (default) keeps the review text and rating, drops the link to the Customer and
     * replaces the name. `DELETE` removes the review. Legal has not decided retention yet.
     */
    customerDeletionPolicy?: ReviewCustomerDeletionPolicy;
    /** Distinct buyer reports that move an approved review to `REPORTED` (hidden until a moderator decides). Default 1. */
    reportHideThreshold?: number;
    defaultPageSize?: number;
    maxPageSize?: number;
    maxTitleLength?: number;
    maxBodyLength?: number;
    maxReplyLength?: number;
    /** Backstop for the per-process aggregate cache. Moderation also invalidates it by tag. */
    summaryCacheTtlSeconds?: number;
}

export type ResolvedReviewsPluginOptions = Required<ReviewsPluginOptions>;

function positiveInt(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

const EVIDENCE_LEVELS = new Set<string>(Object.values(DeliveryEvidenceLevel));

/** Anything invalid falls back to the default, so a bad env value can never loosen a rule. */
export function resolveReviewsOptions(options: ReviewsPluginOptions = {}): ResolvedReviewsPluginOptions {
    const maxPageSize = positiveInt(options.maxPageSize, DEFAULT_REVIEW_MAX_PAGE_SIZE);

    const classifications = (options.fulfillmentBackedClassifications ?? []).filter(value =>
        FULFILLMENT_BACKED_CLASSIFICATIONS.includes(value),
    );

    const minimumEvidenceByHandler: Record<string, DeliveryEvidenceLevel> = {
        [MANUAL_FULFILLMENT_HANDLER_CODE]: DeliveryEvidenceLevel.SELLER_REPORTED,
        'local-hub': DeliveryEvidenceLevel.VERIFIED_HANDOVER,
    };
    for (const [handler, level] of Object.entries(options.minimumEvidenceByHandler ?? {})) {
        // ADMIN_OVERRIDE is never accepted evidence, so it is not a valid minimum either.
        if (EVIDENCE_LEVELS.has(level) && level !== DeliveryEvidenceLevel.ADMIN_OVERRIDE) {
            minimumEvidenceByHandler[handler] = level;
        }
    }

    const providerMinimum = options.providerMinimumEvidence;
    return {
        submissionOpen: options.submissionOpen === true,
        warnWhenSubmissionOpen: options.warnWhenSubmissionOpen === true,
        fulfillmentBackedClassifications: classifications.length ? classifications : ['PHYSICAL_GOODS'],
        minimumEvidenceByHandler,
        providerMinimumEvidence:
            providerMinimum &&
            EVIDENCE_LEVELS.has(providerMinimum) &&
            providerMinimum !== DeliveryEvidenceLevel.ADMIN_OVERRIDE
                ? providerMinimum
                : DeliveryEvidenceLevel.CARRIER_REPORTED,
        customerDeletionPolicy: options.customerDeletionPolicy === 'DELETE' ? 'DELETE' : 'ANONYMISE',
        minimumAttendedSeconds: positiveInt(options.minimumAttendedSeconds, DEFAULT_REVIEW_MIN_ATTENDED_SECONDS),
        reportHideThreshold: positiveInt(options.reportHideThreshold, DEFAULT_REVIEW_REPORT_HIDE_THRESHOLD),
        maxPageSize,
        defaultPageSize: Math.min(positiveInt(options.defaultPageSize, DEFAULT_REVIEW_PAGE_SIZE), maxPageSize),
        maxTitleLength: positiveInt(options.maxTitleLength, DEFAULT_REVIEW_TITLE_MAX_LENGTH),
        maxBodyLength: positiveInt(options.maxBodyLength, DEFAULT_REVIEW_BODY_MAX_LENGTH),
        maxReplyLength: positiveInt(options.maxReplyLength, DEFAULT_REVIEW_REPLY_MAX_LENGTH),
        summaryCacheTtlSeconds: positiveInt(
            options.summaryCacheTtlSeconds,
            DEFAULT_REVIEW_SUMMARY_CACHE_TTL_SECONDS,
        ),
    };
}
