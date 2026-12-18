/**
 * Permission names for BigBlueButton (ADR-007, DEC-077, DEC-079, DEC-080).
 *
 * They live in `contracts` so the seller plugin can grant the two seller permissions, and keep the portal ones
 * out of every seller Role, by name without importing `BigBlueButtonPlugin`. `BigBlueButtonPlugin` defines the
 * matching `PermissionDefinition`s. Seller provisioning only grants a permission that is registered, so a
 * deployment without the BBB plugin simply gets none.
 */
export const BBB_PERMISSION_NAMES = {
    /**
     * Read the free room, its allowance and its meetings. On a seller Channel it shows only that Channel; on the
     * Default Channel (platform operations) it shows every seller.
     */
    readRooms: 'ReadBbbRooms',
    /**
     * Start a meeting in the seller's own free room, join it as moderator and invite one person (DEC-084).
     * Starting a meeting spends the free allowance, so it is a separate permission from reading.
     */
    manageRoom: 'ManageBbbRoom',
    /** Portal only: list the BBB servers. */
    readServers: 'ReadBbbServers',
    /** Portal only: add, change or disable BBB servers and replace their secrets. */
    manageServers: 'ManageBbbServers',
    /** Portal only: credit or add minutes to a seller's free-room allowance (an audited correction). */
    manageAllowance: 'ManageBbbAllowance',
} as const;

/** Granted to the seller owner Role. */
export const BBB_SELLER_PERMISSION_NAMES: readonly string[] = [BBB_PERMISSION_NAMES.readRooms, BBB_PERMISSION_NAMES.manageRoom];

/** Never granted to a seller Role, even when someone lists them in a Role by hand. */
export const BBB_PORTAL_ONLY_PERMISSION_NAMES: readonly string[] = [
    BBB_PERMISSION_NAMES.readServers,
    BBB_PERMISSION_NAMES.manageServers,
    BBB_PERMISSION_NAMES.manageAllowance,
];
