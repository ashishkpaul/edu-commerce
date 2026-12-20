/** Whole minutes for display. Seconds are the stored unit; people think in minutes. */
export function minutes(seconds: number | null | undefined): string {
    if (seconds === null || seconds === undefined) return '-';
    return `${Math.round(seconds / 60)} min`;
}

/**
 * Whole minutes rounded down, for what a new meeting may run. A promise is never rounded up: 42 min 40 s left is
 * "42 min", the same as the Start card's `allowedMinutes`.
 */
export function minutesDown(seconds: number | null | undefined): string {
    if (seconds === null || seconds === undefined) return '-';
    return `${Math.floor(seconds / 60)} min`;
}

export function dateTime(value: string | null | undefined): string {
    return value ? new Date(value).toLocaleString() : '-';
}

export type BadgeVariant = 'success' | 'warning' | 'destructive' | 'outline';

/** One colour rule for room and meeting states, so the two pages agree. */
export function stateVariant(state: string): BadgeVariant {
    if (state === 'ACTIVE') return 'success';
    if (state === 'FAILED') return 'destructive';
    if (state === 'PENDING' || state === 'PROVISIONING') return 'warning';
    return 'outline';
}

export const ERROR_BOX = 'rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive';
export const NOTICE_BOX =
    'rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300';
