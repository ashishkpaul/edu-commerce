import { ID } from '@vendure/core';
import { EntityManager } from 'typeorm';

import { DispatchRequest } from './entities/dispatch-request.entity';

/**
 * The two conditional updates that decide a cancel-versus-send race (PR C2a, owner-approved design D3).
 *
 * Both are a single `UPDATE ... WHERE state = 'QUEUED'` on the same row. PostgreSQL takes a row lock for the
 * first one, the second waits for that transaction to finish, then re-checks its `WHERE` and finds the row no longer
 * `QUEUED`. Exactly one of them changes the row, however the two interleave. They take an `EntityManager` so they
 * run inside whatever transaction the caller holds, and so the race test can drive them from two real connections.
 */

export type CancelOutcome = 'CANCELLED' | 'NOT_QUEUED' | 'MISSING';

/** A person cancels: `QUEUED -> CANCELLED`. `MISSING` (no row) is reported apart so the caller can fail closed. */
export async function cancelIfQueued(manager: EntityManager, fulfillmentId: ID, attempt: number): Promise<CancelOutcome> {
    const repo = manager.getRepository(DispatchRequest);
    // The attempt is named so that an earlier, finished attempt can never be cancelled, or counted, in place of the live one.
    const result = await repo.update({ fulfillmentId, attempt, state: 'QUEUED' } as never, { state: 'CANCELLED' });
    if ((result.affected ?? 0) > 0) return 'CANCELLED';
    const exists = await repo.count({ where: { fulfillmentId, attempt } as never });
    return exists > 0 ? 'NOT_QUEUED' : 'MISSING';
}

/** The worker claims a request to send it: `QUEUED -> SENDING`, taking a lease and counting the attempt. */
export async function claimIfQueued(manager: EntityManager, dispatchRequestId: string, lockedUntil: Date): Promise<boolean> {
    const result = await manager
        .createQueryBuilder()
        .update(DispatchRequest)
        .set({ state: 'SENDING', lockedUntil, sendAttempts: () => '"sendAttempts" + 1' })
        .where({ dispatchRequestId, state: 'QUEUED' })
        .execute();
    return (result.affected ?? 0) > 0;
}
