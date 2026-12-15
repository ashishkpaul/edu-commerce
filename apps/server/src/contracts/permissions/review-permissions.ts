/**
 * Permission names for product reviews (ADR-004, DEC-072).
 *
 * They live in `contracts` so the seller plugin can grant them to seller Roles by name without
 * importing `BuyerEngagementPlugin`. `BuyerEngagementPlugin` defines the matching
 * `PermissionDefinition`s. The seller provisioning code only grants a permission that is
 * registered, so a deployment without the buyer plugin simply gets no review permissions.
 */
export const REVIEW_PERMISSION_NAMES = {
    /** List and read the reviews of the active Channel (a seller sees only its own Channel). */
    read: 'ReadProductReviews',
    /** Approve, reject, or clear reports on reviews of the active Channel. */
    moderate: 'ModerateProductReviews',
    /** Add, change or remove the single public reply on a review of the active Channel. */
    reply: 'ReplyToProductReviews',
} as const;

export const REVIEW_PERMISSION_NAME_LIST: readonly string[] = Object.values(REVIEW_PERMISSION_NAMES);
