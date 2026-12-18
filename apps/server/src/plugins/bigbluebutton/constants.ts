/** Log context shared by the plugin's services. */
export const loggerCtx = 'BigBlueButtonPlugin';

export const BBB_PLUGIN_OPTIONS = Symbol('BBB_PLUGIN_OPTIONS');

/** Longest a stored BBB server name or room name may be. */
export const BBB_NAME_MAX_LENGTH = 100;

/** Queue that creates the meeting on the BBB server. Job data holds the meeting id only (ADR-019). */
export const BBB_PROVISIONING_QUEUE = 'bbb-meeting-provisioning';

/** How long an invite link works (proposed value, DEC-084). */
export const BBB_INVITE_TTL_HOURS = 24;

/** Join URLs one invite may issue, so a dropped connection can rejoin (proposed value, DEC-084). */
export const BBB_INVITE_MAX_USES = 3;

/** Shortest and longest display name a person may join with. */
export const BBB_DISPLAY_NAME_MIN = 2;
export const BBB_DISPLAY_NAME_MAX = 50;
