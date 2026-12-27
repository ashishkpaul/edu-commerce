import { SimpleGraphQLClient } from '@vendure/testing';
import { observe } from './e2e-report';

export interface Attempt<T = any> {
    ok: boolean;
    data?: T;
    /** First GraphQL error code (`FORBIDDEN`, ...) or HTTP-level marker. */
    code?: string;
    message?: string;
}

/** Runs an operation and returns its outcome instead of throwing, so a denial can be asserted and recorded. */
export async function attempt<T = any>(
    client: SimpleGraphQLClient,
    doc: Parameters<SimpleGraphQLClient['query']>[0],
    variables?: Record<string, unknown>,
): Promise<Attempt<T>> {
    try {
        const data = (await client.query(doc, variables)) as T;
        return { ok: true, data };
    } catch (e: any) {
        const first = e?.response?.errors?.[0];
        return {
            ok: false,
            code: first?.extensions?.code ?? (e?.response?.status ? `HTTP_${e.response.status}` : 'UNKNOWN'),
            message: first?.message ?? String(e?.message ?? e).slice(0, 200),
        };
    }
}

export type DenialMechanism = 'PERMISSION' | 'CHANNEL_CONTEXT' | 'OWNERSHIP' | 'CUSTOMER_ASSIGNMENT' | 'AUTHENTICATION' | 'UNATTRIBUTED';

/**
 * One line per denied case for the evidence report (plan section 6): the mechanism, what the denied call
 * returned, and the control that proves it. A case whose mechanism could not be established is recorded as
 * UNATTRIBUTED and never counted as a pass.
 */
export function recordDenial(
    id: string,
    mechanism: DenialMechanism,
    denied: { outcome: string },
    control: string,
): void {
    observe(`DENIAL ${id}`, { mechanism, denied: denied.outcome, control });
}

/** Short outcome label for a denied attempt: error code, or the shape of a successful-but-empty result. */
export function outcomeOf(a: Attempt, empty?: (data: any) => boolean): string {
    if (!a.ok) return `error ${a.code}: ${a.message}`;
    return empty && empty(a.data) ? 'empty/null result' : 'data returned';
}
