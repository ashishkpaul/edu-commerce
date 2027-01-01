import { PermissionDefinition } from '@vendure/core';

/** Platform operators: configure zones and approve, suspend and reinstate pilot sellers (ADR-017 section 8 items 2 and 3). */
export const manageDispatchPlatformPermission = new PermissionDefinition({
    name: 'ManageDispatchPlatform',
    description: 'Portal permission to configure dispatch zones and to approve, suspend, or reinstate sellers for platform dispatch',
});

/** A seller administrator: see the own Channel's dispatch standing and opt in. Not on the default seller role. */
export const manageSellerDispatchPermission = new PermissionDefinition({
    name: 'ManageSellerDispatch',
    description: "Allows a seller administrator to see the own Channel's dispatch standing and opt in to platform dispatch",
});

export const DISPATCH_CUSTOM_PERMISSIONS = [manageDispatchPlatformPermission, manageSellerDispatchPermission];
