/**
 * Public API of `FulfilmentDispatchPlugin`. The worker-context and transition-veto helpers in this folder
 * are deliberately not exported (ADR-020: the system worker context is never reachable from outside).
 */
export * from './fulfilment-dispatch.plugin';
export { DispatchZoneConfig } from './entities/dispatch-zone-config.entity';
export { FulfilmentDispatchPluginOptions } from './types';
