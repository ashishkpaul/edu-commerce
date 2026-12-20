/**
 * What the join page is told. The reasons are coarse on purpose, like the server's: a bad, used or revoked link and
 * a room that is not available look the same, so a stranger learns nothing about rooms or sellers. `opens` and
 * `closed` only ever come with a usable invite, so they reveal nothing to a stranger either.
 */
export type InviteState =
    | {kind: 'join'}
    | {kind: 'wait'}
    | {kind: 'opens'; opensAt: string}
    | {kind: 'closed'}
    | {kind: 'unavailable'}
    | {kind: 'error'; message: string};

export interface AccessAnswer {
    outcome: string;
    reason: string | null;
    opensAt?: string | null;
}

/**
 * The server answers JOIN, or DENY with a reason. `NOT_STARTED` means "come back soon" (the teacher has not
 * started); `NOT_OPEN_YET` with a valid opening time means "come back at that time"; `CLOSED` means the room's
 * window is over. Every other denial is shown as a link that does not work.
 */
export function stateFor(access: AccessAnswer): InviteState {
    if (access.outcome === 'JOIN') return {kind: 'join'};
    if (access.outcome === 'WAIT' || access.reason === 'NOT_STARTED') return {kind: 'wait'};
    if (access.reason === 'NOT_OPEN_YET') {
        const opensAt = access.opensAt && !Number.isNaN(new Date(access.opensAt).getTime()) ? access.opensAt : null;
        return opensAt ? {kind: 'opens', opensAt} : {kind: 'wait'};
    }
    if (access.reason === 'CLOSED') return {kind: 'closed'};
    return {kind: 'unavailable'};
}
