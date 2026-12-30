import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import {
    Fulfillment,
    FulfillmentHandler,
    ID,
    OrderService,
    PluginCommonModule,
    RequestContext,
    TransactionalConnection,
    VendurePlugin,
} from '@vendure/core';
import { DispatchZoneConfig } from '../plugins/fulfilment-dispatch/entities/dispatch-zone-config.entity';

/**
 * Test-only lane for PR B (docs/implementation/FULFILMENT-DISPATCH-FOUNDATION-PLAN.md section 3.2). The registered
 * `local-hub` handler refuses creation in production code, so a registered-handler veto test needs a way to get a
 * real `local-hub` Fulfillment. This plugin replaces **only** the handler's `createFulfillment` on the registered
 * instance. `onFulfillmentTransition`, the veto, the state machine and the transition pipeline stay the production
 * ones, so every transition assertion goes through the real code.
 *
 * - It must be registered after `FulfilmentDispatchPlugin` (the configuration hook fails loudly otherwise).
 * - Registered only through the e2e harness's `extraPlugins`. `FulfilmentDispatchPlugin.init()` has no test gate;
 *   `vendure-config.ts` registers only the production plugin; a default-suite scan enforces both and that no
 *   production source imports this file.
 * - `dispatchStatus` is set at creation from `dispatchTestLane.nextStatus` (the Fulfillment is saved with it) and
 *   afterwards through `DispatchTestLaneService.setStatus`, which uses the repository, never direct SQL.
 */
export const dispatchTestLane = {
    /** The `dispatchStatus` the next created `local-hub` Fulfillment is saved with (null is a valid test value). */
    nextStatus: null as string | null,
    /** Stored as the Fulfillment's tracking code so a test can find the row without decoding API ids. */
    nextTag: '',
};

@Injectable()
export class DispatchTestLaneService implements OnApplicationShutdown {
    constructor(private connection: TransactionalConnection) {}

    async findByTag(ctx: RequestContext, tag: string): Promise<Fulfillment> {
        return this.connection.getRepository(ctx, Fulfillment).findOneOrFail({ where: { trackingCode: tag } });
    }

    /** Sets the persisted status the way the dispatch worker will: through the entity repository. */
    async setStatus(ctx: RequestContext, fulfillmentId: ID, status: string | null): Promise<void> {
        await this.connection.getRepository(ctx, Fulfillment).update(fulfillmentId, { customFields: { dispatchStatus: status } } as never);
    }

    onApplicationShutdown(): void {
        // Un-shadow the prototype method so a handler instance shared inside one process is production code again.
        for (const handler of handlersWithLane) delete (handler as unknown as Record<string, unknown>).createFulfillment;
        handlersWithLane.length = 0;
    }
}

const handlersWithLane: FulfillmentHandler[] = [];

@VendurePlugin({
    imports: [PluginCommonModule],
    providers: [DispatchTestLaneService],
    configuration: config => {
        const handler = config.shippingOptions.fulfillmentHandlers.find(h => h.code === 'local-hub');
        if (!handler) {
            throw new Error('DispatchTestLanePlugin must be registered after FulfilmentDispatchPlugin (no local-hub handler found).');
        }
        (handler as unknown as Record<string, unknown>).createFulfillment = async () => ({
            method: 'local-hub',
            trackingCode: dispatchTestLane.nextTag,
            customFields: { dispatchStatus: dispatchTestLane.nextStatus },
        });
        handlersWithLane.push(handler);
        return config;
    },
})
export class DispatchTestLanePlugin {}

/**
 * Database and transaction helpers for e2e specs, which may not import TransactionalConnection themselves.
 * Registered on its own, with no handler override, so a spec can use it while the production handler stays untouched.
 */
@Injectable()
export class DispatchTestToolsService {
    constructor(private connection: TransactionalConnection, private orders: OrderService) {}

    /** Runs a Fulfillment transition inside a transaction, as the dispatch worker will (the context is copied there). */
    async transitionInTransaction(ctx: RequestContext, fulfillmentId: ID, state: string) {
        return this.connection.withTransaction(ctx, txCtx => this.orders.transitionFulfillmentToState(txCtx, fulfillmentId, state as never));
    }

    async countLocalHubFulfillments(ctx: RequestContext): Promise<number> {
        return this.connection.getRepository(ctx, Fulfillment).count({ where: { handlerCode: 'local-hub' } });
    }

    /** Inserts an enabled zone row at service level, to prove PR B ignores it. */
    async insertEnabledZone(ctx: RequestContext, channelId: ID, zoneCode: string, pincodes: string[]): Promise<void> {
        await this.connection.getRepository(ctx, DispatchZoneConfig).save(
            new DispatchZoneConfig({ channelId, zoneCode, enabled: true, pincodeAllowlist: pincodes }),
        );
    }
}

@VendurePlugin({ imports: [PluginCommonModule], providers: [DispatchTestToolsService] })
export class DispatchTestToolsPlugin {}
