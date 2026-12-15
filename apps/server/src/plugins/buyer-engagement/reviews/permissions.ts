import { PermissionDefinition } from '@vendure/core';

import { REVIEW_PERMISSION_NAMES } from '../../../contracts';

/**
 * Review permissions (ADR-004, PLUGIN-ROADMAP R4). A seller Role holds them for its own Channel only;
 * the marketplace operator works in the Default Channel, where every review is also assigned.
 * The names come from `contracts` so the seller plugin can grant them without importing this plugin.
 */
export const readProductReviewsPermission = new PermissionDefinition({
    name: REVIEW_PERMISSION_NAMES.read,
    description: 'List and read product reviews in the active Channel',
});

export const moderateProductReviewsPermission = new PermissionDefinition({
    name: REVIEW_PERMISSION_NAMES.moderate,
    description: 'Approve or reject product reviews, and clear reports, in the active Channel',
});

export const replyToProductReviewsPermission = new PermissionDefinition({
    name: REVIEW_PERMISSION_NAMES.reply,
    description: 'Add, change or remove the public reply on product reviews in the active Channel',
});

export const reviewPermissions = [
    readProductReviewsPermission,
    moderateProductReviewsPermission,
    replyToProductReviewsPermission,
];
