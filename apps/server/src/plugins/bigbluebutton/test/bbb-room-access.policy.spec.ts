import { describe, expect, it } from 'vitest';

import {
    RoomAccessFacts,
    attendeeSafeReason,
    canManageInvites,
    evaluateRoomAccess,
} from '../access/bbb-room-access.policy';
import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import { cleanDisplayName } from '../bbb-meeting-params';

const NOW = new Date('2026-12-18T10:00:00Z');
const later = new Date(NOW.getTime() + 30 * 60_000);
const earlier = new Date(NOW.getTime() - 1000);
const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
const win = (from: Date | null, until: Date | null) => ({ state: BbbRoomState.IDLE, availableFrom: from, availableUntil: until });

const base: RoomAccessFacts = {
    actor: 'MODERATOR',
    platformView: false,
    sellerCanUseBbb: true,
    room: { state: BbbRoomState.IDLE },
    meeting: null,
    inviteUsable: true,
    allowedSeconds: 1800,
    serverAvailable: true,
    minMeetingSeconds: 60,
    now: NOW,
};
const f = (over: Partial<RoomAccessFacts>): RoomAccessFacts => ({ ...base, ...over });
const open = (state: BbbMeetingState, end: Date | null = later) => ({ state, scheduledEndAt: end });

describe('room access policy', () => {
    const table: Array<[string, RoomAccessFacts, string, string | null]> = [
        // moderator
        ['moderator, idle room, allowance and server: may start', f({}), 'START', null],
        ['moderator, failed room: may start again', f({ room: { state: BbbRoomState.FAILED } }), 'START', null],
        ['moderator, meeting being created: wait', f({ meeting: open(BbbMeetingState.PENDING) }), 'WAIT', null],
        ['moderator, meeting provisioning: wait', f({ meeting: open(BbbMeetingState.PROVISIONING) }), 'WAIT', null],
        ['moderator, meeting active: join', f({ meeting: open(BbbMeetingState.ACTIVE) }), 'JOIN', null],
        ['moderator, meeting past its end: denied', f({ meeting: open(BbbMeetingState.ACTIVE, earlier) }), 'DENY', 'MEETING_ENDED'],
        ['moderator, allowance used up: denied', f({ allowedSeconds: 59 }), 'DENY', 'ALLOWANCE_EXHAUSTED'],
        ['moderator, exactly the minimum: may start', f({ allowedSeconds: 60 }), 'START', null],
        ['moderator, no server: denied', f({ serverAvailable: false }), 'DENY', 'NO_SERVER'],
        ['moderator, suspended seller: denied', f({ sellerCanUseBbb: false }), 'DENY', 'SELLER_NOT_ACTIVE'],
        ['moderator, suspended seller with an open meeting: still denied', f({ sellerCanUseBbb: false, meeting: open(BbbMeetingState.ACTIVE) }), 'DENY', 'SELLER_NOT_ACTIVE'],
        ['moderator on the platform view: denied', f({ platformView: true }), 'DENY', 'PLATFORM_VIEW'],
        ['moderator, no room: denied', f({ room: null }), 'DENY', 'ROOM_MISSING'],
        // attendee
        ['attendee, usable invite, no meeting: not started', f({ actor: 'ATTENDEE' }), 'DENY', 'NOT_STARTED'],
        ['attendee never starts a meeting even with allowance and a server', f({ actor: 'ATTENDEE', allowedSeconds: 99999 }), 'DENY', 'NOT_STARTED'],
        ['attendee, meeting being created: wait', f({ actor: 'ATTENDEE', meeting: open(BbbMeetingState.PENDING) }), 'WAIT', null],
        ['attendee, meeting active: join', f({ actor: 'ATTENDEE', meeting: open(BbbMeetingState.ACTIVE) }), 'JOIN', null],
        ['attendee, invite not usable: denied', f({ actor: 'ATTENDEE', inviteUsable: false, meeting: open(BbbMeetingState.ACTIVE) }), 'DENY', 'INVITE_INVALID'],
        ['attendee, suspended seller: denied', f({ actor: 'ATTENDEE', sellerCanUseBbb: false, meeting: open(BbbMeetingState.ACTIVE) }), 'DENY', 'SELLER_NOT_ACTIVE'],
        ['attendee, meeting past its end: denied', f({ actor: 'ATTENDEE', meeting: open(BbbMeetingState.ACTIVE, earlier) }), 'DENY', 'MEETING_ENDED'],
        ['attendee ignores the platform flag', f({ actor: 'ATTENDEE', platformView: true, meeting: open(BbbMeetingState.ACTIVE) }), 'JOIN', null],
        // availability window
        ['moderator, before the window opens: denied', f({ room: win(at(1), null) }), 'DENY', 'NOT_OPEN_YET'],
        ['moderator, exactly when the window opens: may start', f({ room: win(at(0), null) }), 'START', null],
        ['moderator, inside the window: may start', f({ room: win(at(-60), at(3600)) }), 'START', null],
        ['moderator, a full minute left in the window: may start', f({ room: win(null, at(60)) }), 'START', null],
        ['moderator, 59 seconds left in the window: closed', f({ room: win(null, at(59)) }), 'DENY', 'WINDOW_CLOSED'],
        ['moderator, exactly at the closing time: closed', f({ room: win(null, at(0)) }), 'DENY', 'WINDOW_CLOSED'],
        ['moderator, after the closing time: closed', f({ room: win(at(-7200), at(-3600)) }), 'DENY', 'WINDOW_CLOSED'],
        ['moderator, empty window on both sides: same as no window', f({ room: win(null, null) }), 'START', null],
        ['window beats an exhausted allowance and a missing server', f({ room: win(at(5), null), allowedSeconds: 0, serverAvailable: false }), 'DENY', 'NOT_OPEN_YET'],
        ['a running meeting is not gated by a window that is not open', f({ room: win(at(3600), at(7200)), meeting: open(BbbMeetingState.ACTIVE) }), 'JOIN', null],
        ['a running meeting is not gated by a window that has closed', f({ room: win(null, at(-5)), meeting: open(BbbMeetingState.ACTIVE) }), 'JOIN', null],
        ['suspended seller beats the window', f({ sellerCanUseBbb: false, room: win(at(5), null) }), 'DENY', 'SELLER_NOT_ACTIVE'],
        ['attendee, before the window opens: not open yet', f({ actor: 'ATTENDEE', room: win(at(5), null) }), 'DENY', 'NOT_OPEN_YET'],
        ['attendee, after the window closes: closed', f({ actor: 'ATTENDEE', room: win(null, at(-5)) }), 'DENY', 'WINDOW_CLOSED'],
        ['attendee, inside the window and no meeting yet: not started', f({ actor: 'ATTENDEE', room: win(at(-5), at(3600)) }), 'DENY', 'NOT_STARTED'],
        ['attendee, invite not usable beats the window', f({ actor: 'ATTENDEE', inviteUsable: false, room: win(at(5), null) }), 'DENY', 'INVITE_INVALID'],
    ];

    it.each(table)('%s', (_name, facts, outcome, reason) => {
        expect(evaluateRoomAccess(facts)).toEqual({ outcome, reason });
    });

    it('is a pure function: the same facts give the same answer', () => {
        const facts = f({ meeting: open(BbbMeetingState.ACTIVE) });
        expect(evaluateRoomAccess(facts)).toEqual(evaluateRoomAccess({ ...facts }));
    });

    it('never says START to anyone who is not an active seller moderator', () => {
        const states = [BbbRoomState.IDLE, BbbRoomState.ACTIVE, BbbRoomState.FAILED, BbbRoomState.PROVISIONING];
        for (const actor of ['MODERATOR', 'ATTENDEE'] as const)
            for (const platformView of [true, false])
                for (const sellerCanUseBbb of [true, false])
                    for (const inviteUsable of [true, false])
                        for (const room of [null, ...states.map(state => ({ state }))]) {
                            const decision = evaluateRoomAccess(f({ actor, platformView, sellerCanUseBbb, inviteUsable, room }));
                            if (decision.outcome === 'START') {
                                expect({ actor, platformView, sellerCanUseBbb }).toEqual({ actor: 'MODERATOR', platformView: false, sellerCanUseBbb: true });
                                expect(room).not.toBeNull();
                            }
                        }
    });

    it('lets a seller create an invite before the meeting starts, but not when suspended, on the platform, or without a room', () => {
        const ok = { platformView: false, sellerCanUseBbb: true, room: { state: BbbRoomState.IDLE } };
        expect(canManageInvites(ok).outcome).not.toBe('DENY');
        expect(canManageInvites({ ...ok, sellerCanUseBbb: false })).toEqual({ outcome: 'DENY', reason: 'SELLER_NOT_ACTIVE' });
        expect(canManageInvites({ ...ok, platformView: true })).toEqual({ outcome: 'DENY', reason: 'PLATFORM_VIEW' });
        expect(canManageInvites({ ...ok, room: null })).toEqual({ outcome: 'DENY', reason: 'ROOM_MISSING' });
    });

    it('tells an attendee only a few things, and hides a suspended seller as "not available"', () => {
        expect(attendeeSafeReason('INVITE_INVALID')).toBe('INVITE_INVALID');
        expect(attendeeSafeReason('NOT_STARTED')).toBe('NOT_STARTED');
        expect(attendeeSafeReason('NOT_OPEN_YET')).toBe('NOT_OPEN_YET');
        expect(attendeeSafeReason('WINDOW_CLOSED')).toBe('CLOSED');
        for (const reason of ['SELLER_NOT_ACTIVE', 'ROOM_MISSING', 'MEETING_ENDED', 'NO_SERVER', 'ALLOWANCE_EXHAUSTED', 'PLATFORM_VIEW'] as const) {
            expect(attendeeSafeReason(reason), reason).toBe('NOT_AVAILABLE');
        }
    });
});

describe('display names', () => {
    it('trims, collapses spaces and removes control characters and angle brackets', () => {
        expect(cleanDisplayName('  Asha   K \n')).toBe('Asha K');
        expect(cleanDisplayName('<b>Ravi</b>')).toBe('b Ravi /b');
        expect(cleanDisplayName('A\u0000sha')).toBe('A sha');
    });
    it('refuses names that are too short, too long or not text', () => {
        expect(cleanDisplayName('A')).toBeNull();
        expect(cleanDisplayName('   ')).toBeNull();
        expect(cleanDisplayName('x'.repeat(51))).toBeNull();
        expect(cleanDisplayName('x'.repeat(50))).toHaveLength(50);
        expect(cleanDisplayName(undefined)).toBeNull();
        expect(cleanDisplayName(42)).toBeNull();
    });
});
