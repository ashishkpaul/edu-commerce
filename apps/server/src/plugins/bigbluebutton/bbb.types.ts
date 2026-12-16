/**
 * A room is a small state machine (PLUGIN-ROADMAP B1). For release 1.0 a room is the seller's one free room:
 * `IDLE` has no meeting, `PROVISIONING` is waiting for the BBB `create` call, `ACTIVE` has a meeting that is
 * running, and `FAILED` is a room whose last create attempt failed (it can retry).
 */
export enum BbbRoomState {
    IDLE = 'IDLE',
    PROVISIONING = 'PROVISIONING',
    ACTIVE = 'ACTIVE',
    FAILED = 'FAILED',
}

/** A meeting is one BBB execution. `FAILED` can go back to `PENDING` for a retry (B1). */
export enum BbbMeetingState {
    PENDING = 'PENDING',
    PROVISIONING = 'PROVISIONING',
    ACTIVE = 'ACTIVE',
    COMPLETED = 'COMPLETED',
    FAILED = 'FAILED',
}

/** Release 1.0 has only the free room. Persistent rooms arrive in release 1.1 (ADR-006). */
export enum BbbRoomKind {
    FREE = 'FREE',
}

/** The checksum algorithms BBB servers can be configured with. SHA-256 is the BBB default since 2.x. */
export type BbbChecksumAlgorithm = 'sha1' | 'sha256' | 'sha512';

export const BBB_CHECKSUM_ALGORITHMS: readonly BbbChecksumAlgorithm[] = ['sha1', 'sha256', 'sha512'];
export const DEFAULT_BBB_CHECKSUM_ALGORITHM: BbbChecksumAlgorithm = 'sha256';

/** States in which a meeting still occupies its room. A room can hold at most one of these (ADR-006). */
export const OPEN_MEETING_STATES: readonly BbbMeetingState[] = [
    BbbMeetingState.PENDING,
    BbbMeetingState.PROVISIONING,
    BbbMeetingState.ACTIVE,
];
