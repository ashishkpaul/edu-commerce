import { PermissionDefinition } from '@vendure/core';

/**
 * Portal permissions (ADR-007). Neither is ever granted to a seller Role: BBB servers are platform
 * infrastructure. A seller reads its own room through the seller-scoped API added with the free room.
 */
export const readBbbServersPermission = new PermissionDefinition({
    name: 'ReadBbbServers',
    description: 'Portal permission to list BigBlueButton servers (the secret is never returned)',
});

export const manageBbbServersPermission = new PermissionDefinition({
    name: 'ManageBbbServers',
    description: 'Portal permission to add, change, disable and re-key BigBlueButton servers',
});

export const bbbPermissions = [readBbbServersPermission, manageBbbServersPermission];
