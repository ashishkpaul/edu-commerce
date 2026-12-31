import type { DropCoordinateResolver } from './drop-coordinate-resolver';

/**
 * Options are passed in code. There is no `process.env` in plugin runtime code (AGENTS.md), and PR A, PR B and PR C2a
 * add no new environment variable (the C2b worker will).
 */
export interface FulfilmentDispatchPluginOptions {
    /**
     * Global dispatch switch (the kill switch). Defaults to `false`; `vendure-config.ts` sets `false`. While it is off
     * the `local-hub` handler refuses creation. When on, a Fulfillment is still created only for an enrolled seller in
     * an enabled `DispatchZoneConfig` (ADR-017 section 8). It does not start a worker: there is none yet.
     */
    enabled?: boolean;
    /**
     * Where a drop coordinate comes from. Omitted means "no source": every real order fails closed with
     * `COORDINATES_MISSING`. Only tests pass one. The coordinate-source decision (buyer pin or geocoder) is open.
     */
    dropCoordinateResolver?: DropCoordinateResolver;
}

declare module '@vendure/core/dist/entity/custom-entity-fields' {
    interface CustomFulfillmentFields {
        /** Persisted dispatch status of a `local-hub` Fulfillment; see `dispatch-status.ts`. */
        dispatchStatus?: string | null;
    }
}
