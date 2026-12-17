/** Log context shared by the plugin's services. */
export const loggerCtx = 'BigBlueButtonPlugin';

export const BBB_PLUGIN_OPTIONS = Symbol('BBB_PLUGIN_OPTIONS');

/** Longest a stored BBB server name or room name may be. */
export const BBB_NAME_MAX_LENGTH = 100;

/** Queue that creates the meeting on the BBB server. Job data holds the meeting id only (ADR-019). */
export const BBB_PROVISIONING_QUEUE = 'bbb-meeting-provisioning';
