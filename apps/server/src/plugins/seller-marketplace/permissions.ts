import { PermissionDefinition } from '@vendure/core';

export const manageSellerVerificationPermission = new PermissionDefinition({
    name: 'ManageSellerVerification',
    description: 'Portal permission to review, approve, reject, or suspend sellers',
});

export const readSellerEnquiriesPermission = new PermissionDefinition({
    name: 'ReadSellerEnquiries',
    description: 'Allows reading postpaid service enquiries for the active seller Channel',
});

export const manageSellerEnquiriesPermission = new PermissionDefinition({
    name: 'ManageSellerEnquiries',
    description: 'Allows acknowledging, contacting, converting, or closing postpaid enquiries for the active seller Channel',
});

export const reportPostpaidCompletionPermission = new PermissionDefinition({
    name: 'ReportPostpaidCompletion',
    description: 'Allows reporting completion of a postpaid ServiceEnquiry in the active seller Channel',
});

export const reviewPostpaidCompletionDisputesPermission = new PermissionDefinition({
    name: 'ReviewPostpaidCompletionDisputes',
    description: 'Portal permission to review and resolve disputed postpaid service completions',
});

export const manageSellerDigitalDownloadsPermission = new PermissionDefinition({
    name: 'ManageSellerDigitalDownloads',
    description: 'Allows configuring private digital download assets on ProductVariants in the active seller Channel',
});

export const deleteSellerPermission = new PermissionDefinition({
    name: 'DeleteMarketplaceSeller',
    description: 'Portal superadmin permission to permanently delete a provisioned seller and clean up Channel resources',
});

export const manageQuotaSettingsPermission = new PermissionDefinition({
    name: 'ManageQuotaSettings',
    description: 'Portal permission to read and modify runtime marketplace BBB quota settings',
});

export const manageSellerCategoriesPermission = new PermissionDefinition({
    name: 'ManageSellerCategories',
    description: 'Portal permission to manage platform seller categories and assign categories to sellers',
});

export const manageSellerPickupProfilePermission = new PermissionDefinition({
    name: 'ManageSellerPickupProfile',
    description: 'Allows managing the pickup address, contact and pickup point of the active seller Channel (ADR-017 §3)',
});

export const SELLER_MARKETPLACE_CUSTOM_PERMISSIONS = [
    manageSellerVerificationPermission,
    readSellerEnquiriesPermission,
    manageSellerEnquiriesPermission,
    reportPostpaidCompletionPermission,
    reviewPostpaidCompletionDisputesPermission,
    manageSellerDigitalDownloadsPermission,
    deleteSellerPermission,
    manageQuotaSettingsPermission,
    manageSellerCategoriesPermission,
    manageSellerPickupProfilePermission,
];
