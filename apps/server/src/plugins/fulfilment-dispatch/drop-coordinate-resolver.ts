import type { DispatchCoordSource } from '../fulfilment-contracts';

/**
 * Where a buyer's drop coordinate comes from. **No source exists yet** (no buyer pin, no geocoder; the choice is an
 * open Legal-gated decision), so the production default always answers "missing" and every real order fails closed
 * with `COORDINATES_MISSING` (owner decision, 30 Dec 2026). The seam is here so that decision, when taken, is one
 * implementation and not a rewrite of the guard, and so tests can supply fixture coordinates.
 *
 * It receives the active context and the Order as opaque values (`unknown`) so this file stays free of framework
 * types; a real implementation narrows them.
 */
export interface ResolvedDropCoordinate {
    latitude: number;
    longitude: number;
    coordSource: DispatchCoordSource;
}

export interface DropCoordinateResolver {
    /** The drop coordinate for an Order, or `null` when there is none. `null` always fails closed. */
    resolve(ctx: unknown, order: unknown): Promise<ResolvedDropCoordinate | null>;
}

/** Production default: there is no source, so there is never a coordinate. */
export const missingDropCoordinateResolver: DropCoordinateResolver = {
    resolve: async () => null,
};
