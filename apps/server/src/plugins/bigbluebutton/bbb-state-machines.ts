import { BbbMeetingState, BbbRoomState } from './bbb.types';

/**
 * Allowed moves (PLUGIN-ROADMAP B1). Anything else throws, so a late webhook or a retry cannot
 * push a room or a meeting into a state it has already left.
 */
const ROOM_TRANSITIONS: Readonly<Record<BbbRoomState, readonly BbbRoomState[]>> = {
    [BbbRoomState.IDLE]: [BbbRoomState.PROVISIONING],
    [BbbRoomState.PROVISIONING]: [BbbRoomState.ACTIVE, BbbRoomState.FAILED],
    // The meeting ended, so the room is free to start another.
    [BbbRoomState.ACTIVE]: [BbbRoomState.IDLE],
    // Retry the create call, or give up on the attempt and wait for the next join.
    [BbbRoomState.FAILED]: [BbbRoomState.PROVISIONING, BbbRoomState.IDLE],
};

const MEETING_TRANSITIONS: Readonly<Record<BbbMeetingState, readonly BbbMeetingState[]>> = {
    [BbbMeetingState.PENDING]: [BbbMeetingState.PROVISIONING],
    [BbbMeetingState.PROVISIONING]: [BbbMeetingState.ACTIVE, BbbMeetingState.FAILED],
    [BbbMeetingState.ACTIVE]: [BbbMeetingState.COMPLETED],
    [BbbMeetingState.COMPLETED]: [],
    [BbbMeetingState.FAILED]: [BbbMeetingState.PENDING],
};

/** Thrown when a state change is not in the table above. Not a user error: the caller has a bug or a stale read. */
export class IllegalBbbTransitionError extends Error {
    constructor(
        readonly entity: 'room' | 'meeting',
        readonly from: string,
        readonly to: string,
    ) {
        super(`Illegal BBB ${entity} transition ${from} -> ${to}`);
        this.name = 'IllegalBbbTransitionError';
    }
}

export function canTransitionRoom(from: BbbRoomState, to: BbbRoomState): boolean {
    return ROOM_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canTransitionMeeting(from: BbbMeetingState, to: BbbMeetingState): boolean {
    return MEETING_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertRoomTransition(from: BbbRoomState, to: BbbRoomState): void {
    if (!canTransitionRoom(from, to)) {
        throw new IllegalBbbTransitionError('room', from, to);
    }
}

export function assertMeetingTransition(from: BbbMeetingState, to: BbbMeetingState): void {
    if (!canTransitionMeeting(from, to)) {
        throw new IllegalBbbTransitionError('meeting', from, to);
    }
}

/** A completed meeting never changes again, which is what makes the completion path safe to run twice (B4). */
export function isTerminalMeetingState(state: BbbMeetingState): boolean {
    return state === BbbMeetingState.COMPLETED;
}
