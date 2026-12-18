import { BBB_DISPLAY_NAME_MAX, BBB_DISPLAY_NAME_MIN } from './constants';
import { BbbRoomKind } from './bbb.types';

/** Seats in a free room: one moderator (the seller) and one attendee (ADR-005). */
export const FREE_ROOM_MAX_PARTICIPANTS = 2;

/**
 * The one place that decides recording flags (PLUGIN-ROADMAP B11). The free room never records. A kind that
 * may record later must not send `autoStartRecording=true` together with `allowStartStopRecording=false`,
 * so a moderator can always stop a recording.
 */
export function recordFlagFor(kind: BbbRoomKind): boolean {
    switch (kind) {
        case BbbRoomKind.FREE:
            return false;
        default:
            return false;
    }
}

/** BBB's `name` is 2 to 64 characters. */
export function bbbMeetingName(roomName: string): string {
    const name = roomName.trim().slice(0, 64);
    return name.length >= 2 ? name : 'Free room';
}

/**
 * The name shown to the other person in the meeting. Control characters and angle brackets are removed and
 * spaces collapsed; a name that is then too short or too long is refused (`null`) rather than silently cut.
 */
export function cleanDisplayName(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    // eslint-disable-next-line no-control-regex
    const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
    return name.length >= BBB_DISPLAY_NAME_MIN && name.length <= BBB_DISPLAY_NAME_MAX ? name : null;
}
