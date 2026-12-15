export interface PageInput {
    skip?: number | null;
    take?: number | null;
}

/** Clamps client paging to the plugin's limits. Bad values fall back to the defaults. */
export function resolvePage(
    input: PageInput | null | undefined,
    defaultPageSize: number,
    maxPageSize: number,
): { skip: number; take: number } {
    const skip = Math.max(0, Math.floor(Number(input?.skip ?? 0)) || 0);
    const requested = Math.floor(Number(input?.take ?? defaultPageSize));
    const take = Math.min(maxPageSize, Number.isFinite(requested) && requested > 0 ? requested : defaultPageSize);
    return { skip, take };
}
