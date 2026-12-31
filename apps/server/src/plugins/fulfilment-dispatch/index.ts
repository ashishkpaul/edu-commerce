/**
 * Public API of `FulfilmentDispatchPlugin`. The worker-context and transition-veto helpers in this folder
 * are deliberately not exported (ADR-020: the system worker context is never reachable from outside). The
 * `local-hub` handler instance is also internal; only its code is public.
 */
export * from './fulfilment-dispatch.plugin';
export { DispatchZoneConfig } from './entities/dispatch-zone-config.entity';
export { FulfilmentDispatchPluginOptions } from './types';
export { DISPATCH_STATUSES, DispatchStatus, isKnownDispatchStatus } from './dispatch-status';
export { LOCAL_HUB_HANDLER_CODE } from './local-hub-handler';
export { DispatchRequest } from './entities/dispatch-request.entity';
export { DispatchSellerEnrolment } from './entities/dispatch-seller-enrolment.entity';
export { DispatchAuditEntry } from './entities/dispatch-audit-entry.entity';
export { DispatchEnrolmentService } from './dispatch-enrolment.service';
export { DISPATCH_REQUEST_STATES, DispatchRequestState } from './dispatch-request-state';
export { DropCoordinateResolver, ResolvedDropCoordinate } from './drop-coordinate-resolver';
