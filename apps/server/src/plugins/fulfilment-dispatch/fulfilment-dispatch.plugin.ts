import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { FULFILMENT_DISPATCH_PLUGIN_OPTIONS } from './constants';
import { DispatchEligibilityService } from './dispatch-eligibility.service';
import { DispatchEnrolmentService } from './dispatch-enrolment.service';
import { DispatchRequestService } from './dispatch-request.service';
import { DispatchZoneService } from './dispatch-zone.service';
import { dispatchAdminApiSchema } from './api/schema';
import { DispatchPlatformAdminResolver, DispatchSellerAdminResolver } from './api/dispatch-admin.resolver';
import { DISPATCH_CUSTOM_PERMISSIONS } from './permissions';
import { DispatchAuditEntry } from './entities/dispatch-audit-entry.entity';
import { DispatchRequest } from './entities/dispatch-request.entity';
import { DispatchSellerEnrolment } from './entities/dispatch-seller-enrolment.entity';
import { DispatchZoneConfig } from './entities/dispatch-zone-config.entity';
import { fulfilmentDispatchFulfillmentFields } from './fields/fulfillment-custom-fields';
import { createLocalHubHandler, LOCAL_HUB_HANDLER_CODE } from './local-hub-handler';
import { FulfilmentDispatchPluginOptions } from './types';

/**
 * Owns delivery dispatch (ADR-017, ADR-020). **PR C2a: persistence and eligibility.** On top of PR A and PR B it adds:
 * - the `DispatchRequest`, `DispatchSellerEnrolment` and `DispatchAuditEntry` tables;
 * - the `local-hub` eligibility guard (global switch, seller Channel, enabled zone, enrolment, pickup point, pincode
 *   allowlist, drop coordinate, 7 km cap, valid payload) that replaces PR B's unconditional refusal;
 * - the `DispatchRequest` row, created in the same transaction as the Fulfillment, and the conditional update that
 *   decides a cancel-versus-send race.
 * Still **inert in production**: the global switch is off, nothing can enrol a seller or enable a zone (no API yet),
 * and no real order has a drop coordinate (no source exists), so every real attempt is refused. There is still no job,
 * worker, provider call, route, event subscriber, environment variable or Dashboard page, and the system worker
 * context is not exported. Each later stage needs its own owner approval (DEC-101 Amendment 1).
 *
 * Boundaries (ADR-020 section 3), enforced by an architecture spec: `SellerMarketplacePlugin` and this plugin never
 * import each other (the pickup point arrives through the `PICKUP_POINT_READER` seam in `fulfilment-contracts`);
 * `fulfilment-contracts` imports neither plugin; this plugin does not touch seller-owned tables.
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [DispatchZoneConfig, DispatchRequest, DispatchSellerEnrolment, DispatchAuditEntry],
    providers: [
        { provide: FULFILMENT_DISPATCH_PLUGIN_OPTIONS, useFactory: () => FulfilmentDispatchPlugin.options },
        DispatchEligibilityService,
        DispatchRequestService,
        DispatchEnrolmentService,
        DispatchZoneService,
    ],
    adminApiExtensions: {
        schema: dispatchAdminApiSchema,
        resolvers: [DispatchPlatformAdminResolver, DispatchSellerAdminResolver],
    },
    configuration: config => {
        // Add, never replace: a plain assignment would drop `manual-fulfillment` (core's default handler).
        config.shippingOptions.fulfillmentHandlers = [
            ...config.shippingOptions.fulfillmentHandlers.filter(h => h.code !== LOCAL_HUB_HANDLER_CODE),
            createLocalHubHandler(), // a fresh instance per configuration, never shared between applications
        ];
        const existingPerms = new Set((config.authOptions.customPermissions ?? []).map(p => p.Permission));
        config.authOptions.customPermissions = [
            ...(config.authOptions.customPermissions ?? []),
            ...DISPATCH_CUSTOM_PERMISSIONS.filter(p => !existingPerms.has(p.Permission)),
        ];
        config.customFields.Fulfillment.push(...fulfilmentDispatchFulfillmentFields);
        return config;
    },
    compatibility: '>=3.0.0',
})
export class FulfilmentDispatchPlugin {
    /** @internal */
    static options: FulfilmentDispatchPluginOptions = { enabled: false };

    static init(options: FulfilmentDispatchPluginOptions = {}): Type<FulfilmentDispatchPlugin> {
        this.options = { enabled: false, ...options };
        return FulfilmentDispatchPlugin;
    }
}
