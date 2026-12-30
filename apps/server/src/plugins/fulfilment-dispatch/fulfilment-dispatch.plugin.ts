import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { FULFILMENT_DISPATCH_PLUGIN_OPTIONS } from './constants';
import { DispatchZoneConfig } from './entities/dispatch-zone-config.entity';
import { fulfilmentDispatchFulfillmentFields } from './fields/fulfillment-custom-fields';
import { createLocalHubHandler, LOCAL_HUB_HANDLER_CODE } from './local-hub-handler';
import { FulfilmentDispatchPluginOptions } from './types';

/**
 * Owns delivery dispatch (ADR-017, ADR-020). **PR B: Fulfillment safety.** On top of the PR A tables it adds:
 * - the persisted, read-only `dispatchStatus` Fulfillment custom field (not in the Shop API);
 * - the `local-hub` Fulfillment handler, whose `onFulfillmentTransition` runs the transition veto against that
 *   status and the context. Creation through the handler is **refused** until PR C provides a dispatch path, so
 *   selecting `local-hub` in a shipping method cannot start a dispatch.
 * `manual-fulfillment` is kept and unchanged. There is still no job, worker, route, event subscriber, API,
 * provider call, enabled zone or environment variable, and the system worker context is not exported.
 * Each later stage needs its own owner approval (DEC-101 Amendment 1).
 *
 * Boundaries (ADR-020 section 3), enforced by an architecture spec: `SellerMarketplacePlugin` does not import
 * this plugin; `fulfilment-contracts` imports neither plugin; this plugin does not touch seller-owned tables.
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [DispatchZoneConfig],
    providers: [{ provide: FULFILMENT_DISPATCH_PLUGIN_OPTIONS, useFactory: () => FulfilmentDispatchPlugin.options }],
    configuration: config => {
        // Add, never replace: a plain assignment would drop `manual-fulfillment` (core's default handler).
        config.shippingOptions.fulfillmentHandlers = [
            ...config.shippingOptions.fulfillmentHandlers.filter(h => h.code !== LOCAL_HUB_HANDLER_CODE),
            createLocalHubHandler(), // a fresh instance per configuration, never shared between applications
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
