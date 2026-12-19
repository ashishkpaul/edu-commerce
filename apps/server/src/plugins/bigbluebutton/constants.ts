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

/** Route BBB calls when a meeting ends (`meetingEndedURL`). Relative to the server origin (Task 14.5). */
export const BBB_MEETING_ENDED_PATH = 'webhooks/bbb/meeting-ended';

/** The reconciliation leaves a meeting alone this long after it started, so a fresh meeting is never judged (B9). */
export const BBB_RECONCILE_MIN_AGE_SECONDS = 90;

/**
 * If BBB still reports a meeting as running this long after its scheduled end, the reconciliation asks BBB to end
 * it. BBB's own `duration` should have ended it already, so this is a safety net (B9, proposed value).
 */
export const BBB_FORCE_END_AFTER_SECONDS = 300;

/** Meetings checked in one reconciliation run, oldest first. The next run takes the rest. */
export const BBB_RECONCILE_BATCH = 50;

/** Tries for one saved end callback before it is marked FAILED and logged for an operator (proposed value). */
export const BBB_INBOX_MAX_ATTEMPTS = 8;
