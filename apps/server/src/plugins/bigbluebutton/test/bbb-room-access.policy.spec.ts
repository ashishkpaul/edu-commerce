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

    it('tells an attendee only three things, and hides a suspended seller as "not available"', () => {
        expect(attendeeSafeReason('INVITE_INVALID')).toBe('INVITE_INVALID');
        expect(attendeeSafeReason('NOT_STARTED')).toBe('NOT_STARTED');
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
