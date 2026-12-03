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

export const SELLER_MARKETPLACE_CUSTOM_PERMISSIONS = [
    manageSellerVerificationPermission,
    readSellerEnquiriesPermission,
    manageSellerEnquiriesPermission,
    reportPostpaidCompletionPermission,
    reviewPostpaidCompletionDisputesPermission,
    manageSellerDigitalDownloadsPermission,
];
