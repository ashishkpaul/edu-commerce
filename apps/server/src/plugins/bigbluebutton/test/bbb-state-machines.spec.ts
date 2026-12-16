import { describe, expect, it } from 'vitest';

import { BbbMeetingState, BbbRoomState } from '../bbb.types';
import {
    IllegalBbbTransitionError,
    assertMeetingTransition,
    assertRoomTransition,
    canTransitionMeeting,
    canTransitionRoom,
    isTerminalMeetingState,
} from '../bbb-state-machines';

const roomStates = Object.values(BbbRoomState);
const meetingStates = Object.values(BbbMeetingState);

describe('room state machine (PLUGIN-ROADMAP B1)', () => {
    const allowed: Array<[BbbRoomState, BbbRoomState]> = [
        [BbbRoomState.IDLE, BbbRoomState.PROVISIONING],
        [BbbRoomState.PROVISIONING, BbbRoomState.ACTIVE],
        [BbbRoomState.PROVISIONING, BbbRoomState.FAILED],
        [BbbRoomState.ACTIVE, BbbRoomState.IDLE],
        [BbbRoomState.FAILED, BbbRoomState.PROVISIONING],
        [BbbRoomState.FAILED, BbbRoomState.IDLE],
    ];

    it('allows exactly the listed moves and rejects every other pair', () => {
        for (const from of roomStates) {
            for (const to of roomStates) {
                const expected = allowed.some(([f, t]) => f === from && t === to);
                expect(canTransitionRoom(from, to), `${from} -> ${to}`).toBe(expected);
            }
        }
    });

    it('throws an IllegalBbbTransitionError that names both states', () => {
        expect(() => assertRoomTransition(BbbRoomState.IDLE, BbbRoomState.ACTIVE)).toThrow(IllegalBbbTransitionError);
        expect(() => assertRoomTransition(BbbRoomState.IDLE, BbbRoomState.ACTIVE)).toThrow('IDLE -> ACTIVE');
        expect(() => assertRoomTransition(BbbRoomState.IDLE, BbbRoomState.PROVISIONING)).not.toThrow();
    });

    it('does not allow a room to stay in the same state', () => {
        for (const state of roomStates) {
            expect(canTransitionRoom(state, state)).toBe(false);
        }
    });
});

describe('meeting state machine (PLUGIN-ROADMAP B1)', () => {
    const allowed: Array<[BbbMeetingState, BbbMeetingState]> = [
        [BbbMeetingState.PENDING, BbbMeetingState.PROVISIONING],
        [BbbMeetingState.PROVISIONING, BbbMeetingState.ACTIVE],
        [BbbMeetingState.PROVISIONING, BbbMeetingState.FAILED],
        [BbbMeetingState.ACTIVE, BbbMeetingState.COMPLETED],
        [BbbMeetingState.FAILED, BbbMeetingState.PENDING],
    ];

    it('allows exactly the listed moves and rejects every other pair', () => {
        for (const from of meetingStates) {
            for (const to of meetingStates) {
                const expected = allowed.some(([f, t]) => f === from && t === to);
                expect(canTransitionMeeting(from, to), `${from} -> ${to}`).toBe(expected);
            }
        }
    });

    it('COMPLETED is terminal, so completing twice cannot change anything (B4)', () => {
        expect(isTerminalMeetingState(BbbMeetingState.COMPLETED)).toBe(true);
        for (const to of meetingStates) {
            expect(canTransitionMeeting(BbbMeetingState.COMPLETED, to)).toBe(false);
        }
        expect(isTerminalMeetingState(BbbMeetingState.ACTIVE)).toBe(false);
    });

    it('a failed meeting can only go back to PENDING for a retry', () => {
        expect(() => assertMeetingTransition(BbbMeetingState.FAILED, BbbMeetingState.PENDING)).not.toThrow();
        expect(() => assertMeetingTransition(BbbMeetingState.FAILED, BbbMeetingState.ACTIVE)).toThrow(IllegalBbbTransitionError);
    });
});
