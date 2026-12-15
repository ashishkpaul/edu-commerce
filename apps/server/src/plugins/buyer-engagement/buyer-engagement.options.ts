import {
    DEFAULT_FAVORITES_MAX_PAGE_SIZE,
    DEFAULT_FAVORITES_PAGE_SIZE,
    DEFAULT_MAX_FAVORITES_PER_CUSTOMER,
    DEFAULT_REVIEW_BODY_MAX_LENGTH,
    DEFAULT_REVIEW_MAX_PAGE_SIZE,
    DEFAULT_REVIEW_PAGE_SIZE,
    DEFAULT_REVIEW_REPLY_MAX_LENGTH,
    DEFAULT_REVIEW_REPORT_HIDE_THRESHOLD,
    DEFAULT_REVIEW_SUMMARY_CACHE_TTL_SECONDS,
    DEFAULT_REVIEW_TITLE_MAX_LENGTH,
    MANUAL_FULFILLMENT_HANDLER_CODE,
} from './constants';
import { DeliveryEvidenceLevel } from './reviews/review.types';

export interface BuyerEngagementPluginOptions {
    /**
     * Most Products one Customer can save. Passed from `vendure-config.ts`
     * (`FAVORITES_MAX_PER_CUSTOMER`). The cap is checked before each insert, so under concurrent
     * requests from the same Customer it can be exceeded by at most the number of simultaneous adds.
     */
    maxFavoritesPerCustomer?: number;
    /** Page size when the `favorites` query gets no `take`. */
    defaultPageSize?: number;
    /** Largest page the `favorites` query will return, whatever `take` asks for. */
    maxPageSize?: number;
    /** Review settings (Tasks 13.2 to 13.5). Every field has a default. */
    reviews?: ReviewPluginOptions;
}

/** What happens to a Customer's reviews when the Customer is deleted. */
export type ReviewCustomerDeletionPolicy = 'ANONYMISE' | 'DELETE';

/** Product classifications whose reviews rest on a delivered Fulfillment. The others need their own evidence rule. */
export type FulfillmentBackedClassification = 'PHYSICAL_GOODS' | 'DIGITAL_DOWNLOAD' | 'PREPAID_SERVICE';

const FULFILLMENT_BACKED_CLASSIFICATIONS: readonly FulfillmentBackedClassification[] = [
    'PHYSICAL_GOODS',
    'DIGITAL_DOWNLOAD',
    'PREPAID_SERVICE',
];

export interface ReviewPluginOptions {
    /**
     * Classifications reviewable through a `Delivered` Fulfillment. Default `['PHYSICAL_GOODS']`.
     * `PREPAID_SERVICE` and `DIGITAL_DOWNLOAD` stay out until ADR-004's open gate (the service
     * completion record) is decided; adding them here is how that decision is switched on.
     * `POSTPAID_SERVICE` is not listed: it always uses the buyer-confirmed enquiry.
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

export type ResolvedReviewOptions = Required<ReviewPluginOptions>;

export type ResolvedBuyerEngagementPluginOptions = Required<
    Omit<BuyerEngagementPluginOptions, 'reviews'>
>;

function positiveInt(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

/** Anything that is not a positive whole number falls back to the default, so a bad env value cannot disable a limit. */
export function resolveBuyerEngagementOptions(
    options: BuyerEngagementPluginOptions = {},
): ResolvedBuyerEngagementPluginOptions {
    const maxPageSize = positiveInt(options.maxPageSize, DEFAULT_FAVORITES_MAX_PAGE_SIZE);
    return {
        maxFavoritesPerCustomer: positiveInt(
            options.maxFavoritesPerCustomer,
            DEFAULT_MAX_FAVORITES_PER_CUSTOMER,
        ),
        maxPageSize,
        defaultPageSize: Math.min(
            positiveInt(options.defaultPageSize, DEFAULT_FAVORITES_PAGE_SIZE),
            maxPageSize,
        ),
    };
}

const EVIDENCE_LEVELS = new Set<string>(Object.values(DeliveryEvidenceLevel));

/** Anything invalid falls back to the default, so a bad env value can never loosen a rule. */
export function resolveReviewOptions(options: ReviewPluginOptions = {}): ResolvedReviewOptions {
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
        fulfillmentBackedClassifications: classifications.length ? classifications : ['PHYSICAL_GOODS'],
        minimumEvidenceByHandler,
        providerMinimumEvidence:
            providerMinimum &&
            EVIDENCE_LEVELS.has(providerMinimum) &&
            providerMinimum !== DeliveryEvidenceLevel.ADMIN_OVERRIDE
                ? providerMinimum
                : DeliveryEvidenceLevel.CARRIER_REPORTED,
        customerDeletionPolicy: options.customerDeletionPolicy === 'DELETE' ? 'DELETE' : 'ANONYMISE',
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
