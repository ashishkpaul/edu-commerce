export const BUYER_ENGAGEMENT_PLUGIN_OPTIONS = Symbol('BUYER_ENGAGEMENT_PLUGIN_OPTIONS');

/** Log context shared by the plugin's services. */
export const loggerCtx = 'BuyerEngagementPlugin';

/** A Customer can save at most this many Products (ADR-004, DEC-070). */
export const DEFAULT_MAX_FAVORITES_PER_CUSTOMER = 500;
export const DEFAULT_FAVORITES_PAGE_SIZE = 20;
export const DEFAULT_FAVORITES_MAX_PAGE_SIZE = 50;

export const BUYER_ENGAGEMENT_REVIEW_OPTIONS = Symbol('BUYER_ENGAGEMENT_REVIEW_OPTIONS');

/** Review defaults (ADR-004, DEC-072). Every one can be overridden through `BuyerEngagementPlugin.init({ reviews })`. */
export const DEFAULT_REVIEW_PAGE_SIZE = 10;
export const DEFAULT_REVIEW_MAX_PAGE_SIZE = 50;
export const DEFAULT_REVIEW_TITLE_MAX_LENGTH = 120;
export const DEFAULT_REVIEW_BODY_MAX_LENGTH = 4000;
export const DEFAULT_REVIEW_REPLY_MAX_LENGTH = 2000;
/** One report hides an approved review until a moderator decides (the literal rule in PLUGIN-ROADMAP R4). */
export const DEFAULT_REVIEW_REPORT_HIDE_THRESHOLD = 1;
/** Backstop for the per-process aggregate cache; moderation also invalidates it by tag. */
export const DEFAULT_REVIEW_SUMMARY_CACHE_TTL_SECONDS = 60;
/** Most candidate targets (order lines and enquiries) `reviewEligibility` returns for one Product. */
export const REVIEW_ELIGIBILITY_MAX_TARGETS = 20;

/** Vendure's built-in fulfillment handler code. */
export const MANUAL_FULFILLMENT_HANDLER_CODE = 'manual-fulfillment';

/** Buyer-facing labels (ADR-004). The postpaid label must never say "Verified Purchase". */
export const VERIFIED_PURCHASE_LABEL = 'Verified Purchase';
export const POSTPAID_REVIEW_LABEL =
    'Buyer-confirmed service completion — payment not verified by Saa9vi';

/** Shown when a Customer is deleted and a name snapshot would otherwise be needed. */
export const FALLBACK_AUTHOR_NAME = 'Verified buyer';
