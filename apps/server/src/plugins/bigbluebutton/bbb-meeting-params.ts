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
