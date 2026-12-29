import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { FULFILMENT_DISPATCH_PLUGIN_OPTIONS } from './constants';
import { DispatchZoneConfig } from './entities/dispatch-zone-config.entity';
import { FulfilmentDispatchPluginOptions } from './types';

/**
 * Owns delivery dispatch (ADR-017, ADR-020). **This is the disabled foundation (PR A): it registers its
 * tables and nothing else.** It adds no Fulfillment handler, no custom field, no job, no route, no event
 * subscriber and no API, so registering it changes no behaviour, including `manual-fulfillment`. The
 * transition veto, the `local-hub` handler and the persisted `dispatchStatus` come in later PRs, each under
 * its own owner approval (DEC-101 Amendment 1).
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
