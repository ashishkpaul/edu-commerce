import { PermissionDefinition } from '@vendure/core';

export const manageSellerRazorpayPermission = new PermissionDefinition({
    name: 'ManageSellerRazorpay',
    description:
        'Allows a seller administrator to configure, verify, and toggle Razorpay credentials in their own Channel',
});

export const managePlatformRazorpayPermission = new PermissionDefinition({
    name: 'ManagePlatformRazorpay',
    description:
        'Portal operations permission to manage Razorpay Route linked accounts, transfers, holds, and settlement reconciliation',
});

export const RAZORPAY_COMMERCE_CUSTOM_PERMISSIONS = [
    manageSellerRazorpayPermission,
    managePlatformRazorpayPermission,
];
