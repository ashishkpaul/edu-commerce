/**
 * Options are passed in code. There is no `process.env` in plugin runtime code (AGENTS.md), and PR A and PR B add no
 * new environment variable.
 */
export interface FulfilmentDispatchPluginOptions {
    /**
     * Global dispatch switch. Defaults to `false`. It changes nothing either way yet: the plugin has no worker,
     * route or job, and the `local-hub` handler refuses creation. Dispatch is switched on per zone with
     * `DispatchZoneConfig.enabled` (ADR-017 section 8) once those parts exist.
     */
    enabled?: boolean;
}

declare module '@vendure/core/dist/entity/custom-entity-fields' {
    interface CustomFulfillmentFields {
        /** Persisted dispatch status of a `local-hub` Fulfillment; see `dispatch-status.ts`. */
        dispatchStatus?: string | null;
    }
}
