/**
 * Runtime settings keys for the free BBB room caps (ADR-005). The settings are registered, validated and
 * written (permission `ManageQuotaSettings`) by `SellerMarketplacePlugin`; `BigBlueButtonPlugin` only reads
 * them. Both import the names from here, so neither imports the other.
 */
export const MARKETPLACE_QUOTA_NAMESPACE = 'marketplaceQuotas';

export const MARKETPLACE_QUOTA_KEYS = {
    freeRoomDailyMinutes: `${MARKETPLACE_QUOTA_NAMESPACE}.freeRoomDailyMinutes`,
    freeRoomMonthlyBudgetMinutes: `${MARKETPLACE_QUOTA_NAMESPACE}.freeRoomMonthlyBudgetMinutes`,
} as const;

/** Used when neither the seller Channel nor the Default Channel has a value (ADR-005 initial UI defaults). */
export const DEFAULT_FREE_ROOM_DAILY_MINUTES = 45;
export const DEFAULT_FREE_ROOM_MONTHLY_BUDGET_MINUTES = 600;
