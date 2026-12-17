import { PermissionDefinition } from '@vendure/core';

/**
 * Portal permissions (ADR-007). None of them is ever granted to a seller Role: BBB servers, the all-seller room
 * list and allowance corrections are platform operations. A seller will read its own room through a seller-scoped
 * API that arrives with the join task (AI-GUIDE Task 14.4).
 */
export const readBbbServersPermission = new PermissionDefinition({
    name: 'ReadBbbServers',
    description: 'Portal permission to list BigBlueButton servers (the secret is never returned)',
});

export const manageBbbServersPermission = new PermissionDefinition({
    name: 'ManageBbbServers',
    description: 'Portal permission to add, change, disable and re-key BigBlueButton servers',
});

export const readBbbRoomsPermission = new PermissionDefinition({
    name: 'ReadBbbRooms',
    description: 'Portal permission to list every seller free room, its meetings and its allowance use',
});

export const manageBbbAllowancePermission = new PermissionDefinition({
    name: 'ManageBbbAllowance',
    description: 'Portal permission to credit or add free-room minutes for a seller Channel (an audited correction)',
});

export const bbbPermissions = [
    readBbbServersPermission,
    manageBbbServersPermission,
    readBbbRoomsPermission,
    manageBbbAllowancePermission,
];
