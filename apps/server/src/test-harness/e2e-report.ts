import { currentIdStrategy } from './marketplace-e2e-config';

/**
 * Observation and finding lines for the evidence report (docs/testing/PR-B-BASELINE-TEST-PLAN.md
 * section 9). They are printed on one line each with a fixed prefix so the report can be assembled
 * from the run output. Observations never make a test pass or fail on business behaviour.
 */
export function observe(id: string, data: unknown): void {
    // eslint-disable-next-line no-console
    console.log(`[OBSERVATION ${id}] [ids=${currentIdStrategy()}] ${JSON.stringify(data)}`);
}

export function finding(id: string, data: unknown): void {
    // eslint-disable-next-line no-console
    console.log(`[FINDING ${id}] [ids=${currentIdStrategy()}] ${JSON.stringify(data)}`);
}

/** Does this API ID look like what the active strategy produces? */
export function isEncodedId(id: unknown): boolean {
    if (typeof id !== 'string') return false;
    return currentIdStrategy() === 'testing' ? /^T_\d+$/.test(id) : /^\d+$/.test(id);
}

/** The internal integer behind an API ID under the active strategy. */
export function internalId(id: string): number {
    return Number(currentIdStrategy() === 'testing' ? id.replace(/^T_/, '') : id);
}
