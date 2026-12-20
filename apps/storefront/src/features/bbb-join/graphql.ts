import {parse} from 'graphql';
import type {TadaDocumentNode} from 'gql.tada';

/**
 * The BigBlueButton Shop API extension is not part of the storefront's gql.tada introspection, so these
 * documents are built with graphql's `parse` and cast to the expected shape (same approach as the seller
 * verification feature).
 */
export type BbbAttendeeOutcome = 'JOIN' | 'WAIT' | 'DENY';
export type BbbAttendeeReason = 'INVITE_INVALID' | 'NOT_STARTED' | 'NOT_OPEN_YET' | 'CLOSED' | 'NOT_AVAILABLE';

export interface BbbInviteAccessResult {
    bbbInviteAccess: {
        outcome: BbbAttendeeOutcome;
        reason: BbbAttendeeReason | null;
        /** ISO time the room opens; only set with `NOT_OPEN_YET`. */
        opensAt: string | null;
    };
}

export interface JoinBbbRoomResult {
    joinBbbRoomAsAttendee: {
        outcome: BbbAttendeeOutcome;
        reason: BbbAttendeeReason | null;
        opensAt: string | null;
        url: string | null;
    };
}

export const BbbInviteAccessQuery = parse(`
    query BbbInviteAccess($token: String!) {
        bbbInviteAccess(token: $token) {
            outcome
            reason
            opensAt
        }
    }
`) as unknown as TadaDocumentNode<BbbInviteAccessResult, {token: string}>;

export const JoinBbbRoomMutation = parse(`
    mutation JoinBbbRoomAsAttendee($token: String!, $displayName: String!) {
        joinBbbRoomAsAttendee(token: $token, displayName: $displayName) {
            outcome
            reason
            opensAt
            url
        }
    }
`) as unknown as TadaDocumentNode<JoinBbbRoomResult, {token: string; displayName: string}>;
