export const BUYER_ENGAGEMENT_PLUGIN_OPTIONS = Symbol('BUYER_ENGAGEMENT_PLUGIN_OPTIONS');

/** Log context shared by the plugin's services. */
export const loggerCtx = 'BuyerEngagementPlugin';

/** A Customer can save at most this many Products (ADR-004, DEC-070). */
export const DEFAULT_MAX_FAVORITES_PER_CUSTOMER = 500;
export const DEFAULT_FAVORITES_PAGE_SIZE = 20;
export const DEFAULT_FAVORITES_MAX_PAGE_SIZE = 50;
