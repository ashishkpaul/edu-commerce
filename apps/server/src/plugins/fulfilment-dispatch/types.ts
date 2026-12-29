/**
 * Options are passed in code. There is no `process.env` in plugin runtime code (AGENTS.md), and PR A adds no
 * new environment variable.
 */
export interface FulfilmentDispatchPluginOptions {
    /**
     * Global dispatch switch. Defaults to `false`. In this foundation it changes nothing either way: the plugin
     * registers its tables and has no handler, worker, route or job. Dispatch is switched on per zone with
     * `DispatchZoneConfig.enabled` (ADR-017 section 8) once those parts exist.
     */
    enabled?: boolean;
}
