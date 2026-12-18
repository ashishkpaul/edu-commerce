import { PermissionDefinition } from '@vendure/core';

import { BBB_PERMISSION_NAMES } from '../../contracts/permissions/bbb-permissions';

/**
 * BBB permissions (ADR-007, DEC-080, DEC-084). Five names, two seller permissions:
 *
 * - `ReadBbbRooms` is granted to the seller owner Role by name (see `contracts`). It shows a seller only its own
 *   Channel: the resolvers scope every read to the active Channel unless it is the Default Channel.
 * - `ManageBbbRoom` is also granted to the seller owner Role: start a meeting, join as moderator, invite one
 *   person. It acts only on the active seller Channel's own room and is refused on the Default Channel.
 * - `ReadBbbServers`, `ManageBbbServers` and `ManageBbbAllowance` are portal only. They are never granted to a
 *   seller Role, and the resolvers also refuse them outside the Default Channel.
 */
export const readBbbServersPermission = new PermissionDefinition({
    name: BBB_PERMISSION_NAMES.readServers,
    description: 'Portal permission to list BigBlueButton servers (the secret is never returned)',
});

export const manageBbbServersPermission = new PermissionDefinition({
    name: BBB_PERMISSION_NAMES.manageServers,
    description: 'Portal permission to add, change, disable and re-key BigBlueButton servers',
});

export const readBbbRoomsPermission = new PermissionDefinition({
    name: BBB_PERMISSION_NAMES.readRooms,
    description:
        'Read the free room, its allowance and its meetings. A seller sees only its own Channel; the Default Channel sees every seller',
});

export const manageBbbRoomPermission = new PermissionDefinition({
    name: BBB_PERMISSION_NAMES.manageRoom,
    description:
        "Start a meeting in the seller's own free room, join it as moderator and invite one person. Spends the free allowance",
});

export const manageBbbAllowancePermission = new PermissionDefinition({
    name: BBB_PERMISSION_NAMES.manageAllowance,
    description: 'Portal permission to credit or add free-room minutes for a seller Channel (an audited correction)',
});

export const bbbPermissions = [
    readBbbServersPermission,
    manageBbbServersPermission,
    readBbbRoomsPermission,
    manageBbbRoomPermission,
    manageBbbAllowancePermission,
];
