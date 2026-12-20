'use server';

import {mutate} from '@/platform/vendure/api';
import {BbbInviteAccessQuery, JoinBbbRoomMutation} from './graphql';
import {cleanDisplayName} from './display-name';
import {stateFor, type InviteState} from './invite-state';

export type {InviteState};

export type JoinResult = {kind: 'join'; url: string} | Exclude<InviteState, {kind: 'join'}>;

const GENERIC_ERROR = 'Something went wrong. Please try again in a moment.';

function friendlyError(error: unknown): string {
    const message = error instanceof Error ? error.message : '';
    // The server's rate-limit message is already written for the person.
    return /too many attempts/i.test(message) ? message : GENERIC_ERROR;
}

/** Only an http(s) address is ever opened, whatever the server sends. */
function safeUrl(value: string | null | undefined): string | null {
    if (!value) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
    } catch {
        return null;
    }
}

export async function checkInviteAction(token: string): Promise<InviteState> {
    if (!token || token.length > 200) return {kind: 'unavailable'};
    try {
        // `mutate` is used for the lookup too because it forwards the visitor's address, so the server's
        // per-address limit counts the visitor and not the storefront.
        const {data} = await mutate(BbbInviteAccessQuery, {token});
        return stateFor(data.bbbInviteAccess);
    } catch (error) {
        return {kind: 'error', message: friendlyError(error)};
    }
}

export async function joinRoomAction(token: string, displayName: string): Promise<JoinResult> {
    if (!token || token.length > 200) return {kind: 'unavailable'};
    const name = cleanDisplayName(displayName);
    if (!name) return {kind: 'error', message: 'Enter a name of 2 to 50 characters.'};
    try {
        const {data} = await mutate(JoinBbbRoomMutation, {token, displayName: name});
        const result = data.joinBbbRoomAsAttendee;
        if (result.outcome === 'JOIN') {
            const url = safeUrl(result.url);
            return url ? {kind: 'join', url} : {kind: 'error', message: GENERIC_ERROR};
        }
        const state = stateFor(result);
        return state.kind === 'join' ? {kind: 'error', message: GENERIC_ERROR} : state;
    } catch (error) {
        return {kind: 'error', message: friendlyError(error)};
    }
}
