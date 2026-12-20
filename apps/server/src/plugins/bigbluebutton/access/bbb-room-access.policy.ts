import { BbbMeetingState, BbbRoomState } from '../bbb.types';

/**
 * The room-access policy (PLUGIN-ROADMAP B6, AI-GUIDE Task 14.4). Pure functions: no database, no BBB, no clock.
 * The preview ("can I see or use this room") and the join action both call `evaluateRoomAccess` with the same
 * facts, so the two cannot drift, and a denied caller can never cause a meeting to be created.
 */
export type RoomActor = 'MODERATOR' | 'ATTENDEE';

export type RoomOutcome =
    /** Allowed, and a meeting is running: issue a join URL. */
    | 'JOIN'
    /** Allowed, and a meeting is being created: ask again in a moment. */
    | 'WAIT'
    /** Moderator only: allowed, and no meeting is open, so one may be reserved. */
    | 'START'
    | 'DENY';

export type RoomDenyReason =
    /** The seller is suspended, not verified or unknown. A moderator is told; an attendee is not (see `attendeeSafeReason`). */
    | 'SELLER_NOT_ACTIVE'
    /** The active Channel is the Default Channel (platform), which has no free room of its own. */
    | 'PLATFORM_VIEW'
    | 'ROOM_MISSING'
    | 'ALLOWANCE_EXHAUSTED'
    | 'NO_SERVER'
    | 'NOT_STARTED'
    /** The seller's availability window has not opened yet. */
    | 'NOT_OPEN_YET'
    /** The seller's availability window has ended (or too little of it is left to run a meeting). */
    | 'WINDOW_CLOSED'
    | 'MEETING_ENDED'
    | 'INVITE_INVALID';

export interface RoomAccessFacts {
    actor: RoomActor;
    /** The active Channel is the Default Channel. Only meaningful for a moderator. */
    platformView: boolean;
    /** The seller's readiness says it may use BBB. Unknown or unreadable means false (fail closed). */
    sellerCanUseBbb: boolean;
    room: { state: BbbRoomState; availableFrom?: Date | null; availableUntil?: Date | null } | null;
    /** The open meeting of the room, if any. */
    meeting: { state: BbbMeetingState; scheduledEndAt: Date | null } | null;
    /** Attendee only: the invite is known, not expired, not revoked and not used up. */
    inviteUsable: boolean;
    /** Moderator, no open meeting: seconds a new meeting could run, and whether a server is available. */
    allowedSeconds: number;
    serverAvailable: boolean;
    /** The shortest meeting that may be started (seconds). */
    minMeetingSeconds: number;
    now: Date;
}

export type RoomAccessDecision =
    | { outcome: 'JOIN' | 'WAIT' | 'START'; reason: null }
    | { outcome: 'DENY'; reason: RoomDenyReason };

const allow = (outcome: 'JOIN' | 'WAIT' | 'START'): RoomAccessDecision => ({ outcome, reason: null });
const deny = (reason: RoomDenyReason): RoomAccessDecision => ({ outcome: 'DENY', reason });

export function evaluateRoomAccess(facts: RoomAccessFacts): RoomAccessDecision {
    if (facts.actor === 'ATTENDEE') {
        // An attendee never starts a meeting and never learns why a seller's room is unavailable.
        if (!facts.inviteUsable) return deny('INVITE_INVALID');
        if (!facts.sellerCanUseBbb || !facts.room) return deny('SELLER_NOT_ACTIVE');
        return joinOrWait(facts, false);
    }

    if (facts.platformView) return deny('PLATFORM_VIEW');
    if (!facts.sellerCanUseBbb) return deny('SELLER_NOT_ACTIVE');
    if (!facts.room) return deny('ROOM_MISSING');
    return joinOrWait(facts, true);
}

function joinOrWait(facts: RoomAccessFacts, canStart: boolean): RoomAccessDecision {
    const meeting = facts.meeting;
    if (meeting) {
        if (meeting.scheduledEndAt && meeting.scheduledEndAt.getTime() <= facts.now.getTime()) {
            return deny('MEETING_ENDED');
        }
        return allow(meeting.state === BbbMeetingState.ACTIVE ? 'JOIN' : 'WAIT');
    }
    // The availability window only gates a meeting that does not exist yet. A running meeting is ended by BBB at
    // `availableUntil` (the start clamps its length), so it needs no check here.
    const window = windowDenial(facts);
    if (window) return deny(window);
    if (!canStart) return deny('NOT_STARTED');
    if (!facts.serverAvailable) return deny('NO_SERVER');
    if (facts.allowedSeconds < facts.minMeetingSeconds) return deny('ALLOWANCE_EXHAUSTED');
    return allow('START');
}

function windowDenial(facts: RoomAccessFacts): 'NOT_OPEN_YET' | 'WINDOW_CLOSED' | null {
    const from = facts.room?.availableFrom ?? null;
    const until = facts.room?.availableUntil ?? null;
    const now = facts.now.getTime();
    if (from && now < from.getTime()) return 'NOT_OPEN_YET';
    // Too little of the window is left to run even the shortest meeting: treat it as closed.
    if (until && until.getTime() - now < facts.minMeetingSeconds * 1000) return 'WINDOW_CLOSED';
    return null;
}

/**
 * Who may create or replace an invite: a seller moderator of an active seller with a room. It does not depend on
 * the allowance or on a server, so a seller can send the link before starting the meeting.
 */
export function canManageInvites(facts: Pick<RoomAccessFacts, 'platformView' | 'sellerCanUseBbb' | 'room'>): RoomAccessDecision {
    if (facts.platformView) return deny('PLATFORM_VIEW');
    if (!facts.sellerCanUseBbb) return deny('SELLER_NOT_ACTIVE');
    if (!facts.room) return deny('ROOM_MISSING');
    return allow('START');
}

/** What an attendee may be told. A suspended seller looks the same as a room that is not there. */
export function attendeeSafeReason(
    reason: RoomDenyReason,
): 'INVITE_INVALID' | 'NOT_STARTED' | 'NOT_OPEN_YET' | 'CLOSED' | 'NOT_AVAILABLE' {
    switch (reason) {
        case 'INVITE_INVALID':
            return 'INVITE_INVALID';
        case 'NOT_STARTED':
            return 'NOT_STARTED';
        case 'NOT_OPEN_YET':
            return 'NOT_OPEN_YET';
        case 'WINDOW_CLOSED':
            return 'CLOSED';
        default:
            return 'NOT_AVAILABLE';
    }
}
