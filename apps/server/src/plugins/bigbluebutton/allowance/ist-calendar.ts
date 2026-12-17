/**
 * The free allowance resets at the `Asia/Kolkata` day boundary (ADR-005). India has no daylight saving, so
 * the zone is a fixed +05:30 offset and the keys can be computed without a time-zone database.
 */
const IST_OFFSET_MS = 330 * 60 * 1000;

function shifted(date: Date): string {
    return new Date(date.getTime() + IST_OFFSET_MS).toISOString();
}

/** `YYYY-MM-DD` of the Asia/Kolkata calendar day that contains `date`. */
export function istDayKey(date: Date): string {
    return shifted(date).slice(0, 10);
}

/** `YYYY-MM` of the Asia/Kolkata calendar month that contains `date`. */
export function istMonthKey(date: Date): string {
    return shifted(date).slice(0, 7);
}
