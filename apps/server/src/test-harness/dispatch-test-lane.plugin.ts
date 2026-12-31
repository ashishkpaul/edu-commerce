import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
    Fulfillment,
    ID,
    OrderService,
    PluginCommonModule,
    RequestContext,
    TransactionalConnection,
    VendurePlugin,
} from '@vendure/core';
import { DispatchEnrolmentService } from '../plugins/fulfilment-dispatch/dispatch-enrolment.service';
import { DispatchRequestService } from '../plugins/fulfilment-dispatch/dispatch-request.service';
import { DropCoordinateResolver, ResolvedDropCoordinate } from '../plugins/fulfilment-dispatch/drop-coordinate-resolver';
import { DispatchAuditEntry } from '../plugins/fulfilment-dispatch/entities/dispatch-audit-entry.entity';
import { DispatchRequest } from '../plugins/fulfilment-dispatch/entities/dispatch-request.entity';
import { DispatchZoneConfig } from '../plugins/fulfilment-dispatch/entities/dispatch-zone-config.entity';
import { dispatchStatusFor, DispatchRequestState } from '../plugins/fulfilment-dispatch/dispatch-request-state';

/**
 * Test-only helpers for the dispatch e2e specs (PR B and C2a). Registered only through the e2e harness's
 * `extraPlugins`; `vendure-config.ts` registers none of them and a default-suite scan enforces that no production
 * source imports this file.
 *
 * Since PR C2a the production `local-hub` handler is the real one in every spec: **nothing here replaces its
 * `createFulfillment` or its transition hook any more**. A `local-hub` Fulfillment is created through the Admin
 * API like a seller would, and the veto, the request row and the cancel exclusion are all production code. What the
 * helpers do:
 * - supply a drop coordinate, because no real source exists (`fixtureDropCoordinateResolver`, passed to
 *   `FulfilmentDispatchPlugin.init`);
 * - seed what has no API yet (zone rows, enrolment) through the production services;
 * - put a Fulfillment into a status the real flow cannot reach yet (`ACCEPTED`, `FAILED`...), through the entity
 *   repository, the way the worker will.
 */

/** The drop coordinate every order resolves to in a spec; `null` means "none" (the production behaviour). */
export const dispatchDropFixture: { coordinate: ResolvedDropCoordinate | null } = { coordinate: null };

export const fixtureDropCoordinateResolver: DropCoordinateResolver = {
    resolve: async () => dispatchDropFixture.coordinate,
};

@Injectable()
export class DispatchTestLaneService {
    constructor(private connection: TransactionalConnection) {}

    /** The most recently created `local-hub` Fulfillment (specs create them one at a time). */
    async findLatest(ctx: RequestContext): Promise<Fulfillment> {
        return this.connection
            .getRepository(ctx, Fulfillment)
            .findOneOrFail({ where: { handlerCode: 'local-hub' }, order: { id: 'DESC' } });
    }

    async findById(ctx: RequestContext, fulfillmentId: ID): Promise<Fulfillment> {
        return this.connection.getRepository(ctx, Fulfillment).findOneOrFail({ where: { id: fulfillmentId } });
    }

    /** Sets the persisted status the way the dispatch worker will: through the entity repository. */
    async setStatus(ctx: RequestContext, fulfillmentId: ID, status: string | null): Promise<void> {
        await this.connection.getRepository(ctx, Fulfillment).update(fulfillmentId, { customFields: { dispatchStatus: status } } as never);
    }

    /** Moves the request row and the seller-visible status together, as a real worker will. */
    async setRequestState(ctx: RequestContext, fulfillmentId: ID, state: DispatchRequestState): Promise<void> {
        await this.connection.getRepository(ctx, DispatchRequest).update({ fulfillmentId } as never, { state });
        await this.setStatus(ctx, fulfillmentId, dispatchStatusFor(state));
    }
}

@VendurePlugin({
    imports: [PluginCommonModule],
    providers: [DispatchTestLaneService],
})
export class DispatchTestLanePlugin {}

/**
 * Database and transaction helpers for e2e specs, which may not import TransactionalConnection themselves.
 * Registered on its own, so a spec can use it while the production handler stays untouched.
 */
@Injectable()
export class DispatchTestToolsService {
    constructor(
        private connection: TransactionalConnection,
        private orders: OrderService,
        private moduleRef: ModuleRef,
    ) {}

    /** The dispatch services are not exported by their module, so they are looked up (as the production guard looks up the pickup reader). */
    private get enrolment(): DispatchEnrolmentService {
        return this.moduleRef.get(DispatchEnrolmentService, { strict: false });
    }
    private get requests(): DispatchRequestService {
        return this.moduleRef.get(DispatchRequestService, { strict: false });
    }

    /** Runs a Fulfillment transition inside a transaction, as the dispatch worker will (the context is copied there). */
    async transitionInTransaction(ctx: RequestContext, fulfillmentId: ID, state: string) {
        return this.connection.withTransaction(ctx, txCtx => this.orders.transitionFulfillmentToState(txCtx, fulfillmentId, state as never));
    }

    async countLocalHubFulfillments(ctx: RequestContext): Promise<number> {
        return this.connection.getRepository(ctx, Fulfillment).count({ where: { handlerCode: 'local-hub' } });
    }

    /** Inserts a zone row at service level (there is no zone API yet). */
    async insertZone(
        ctx: RequestContext,
        channelId: ID,
        zoneCode: string,
        pincodes: string[],
        extra: Partial<Pick<DispatchZoneConfig, 'enabled' | 'maxDistanceKm' | 'acceptanceWindowMinutes' | 'maxDeliveryAttempts'>> = {},
    ): Promise<void> {
        await this.connection.getRepository(ctx, DispatchZoneConfig).save(
            new DispatchZoneConfig({ channelId, zoneCode, enabled: true, pincodeAllowlist: pincodes, ...extra }),
        );
    }

    /** Kept for PR B specs: an enabled zone row. */
    async insertEnabledZone(ctx: RequestContext, channelId: ID, zoneCode: string, pincodes: string[]): Promise<void> {
        await this.insertZone(ctx, channelId, zoneCode, pincodes);
    }

    async setZoneEnabled(ctx: RequestContext, channelId: ID, zoneCode: string, enabled: boolean): Promise<void> {
        await this.connection.getRepository(ctx, DispatchZoneConfig).update({ channelId, zoneCode } as never, { enabled });
    }

    async setZonePincodes(ctx: RequestContext, channelId: ID, zoneCode: string, pincodes: string[]): Promise<void> {
        await this.connection.getRepository(ctx, DispatchZoneConfig).update({ channelId, zoneCode } as never, { pincodeAllowlist: pincodes });
    }

    async setZoneMaxDistanceKm(ctx: RequestContext, channelId: ID, zoneCode: string, maxDistanceKm: number): Promise<void> {
        await this.connection.getRepository(ctx, DispatchZoneConfig).update({ channelId, zoneCode } as never, { maxDistanceKm });
    }

    async optIn(ctx: RequestContext, channelId: ID) {
        return this.enrolment.optIn(ctx, channelId);
    }
    async approve(ctx: RequestContext, channelId: ID) {
        return this.enrolment.approve(ctx, channelId);
    }
    async suspend(ctx: RequestContext, channelId: ID) {
        return this.enrolment.suspend(ctx, channelId);
    }
    async reinstate(ctx: RequestContext, channelId: ID) {
        return this.enrolment.reinstate(ctx, channelId);
    }

    async auditActions(ctx: RequestContext, channelId: ID): Promise<string[]> {
        const rows = await this.connection.getRepository(ctx, DispatchAuditEntry).find({ where: { channelId }, order: { id: 'ASC' } });
        return rows.map(r => r.action);
    }

    async findRequest(ctx: RequestContext, fulfillmentId: ID): Promise<DispatchRequest | null> {
        return this.connection.getRepository(ctx, DispatchRequest).findOne({ where: { fulfillmentId } });
    }

    async countRequests(ctx: RequestContext): Promise<number> {
        return this.connection.getRepository(ctx, DispatchRequest).count();
    }

    /** What a worker's claim does (PR C2b); used to prove a person cannot cancel what is being sent. */
    async claimForSending(ctx: RequestContext, dispatchRequestId: string): Promise<boolean> {
        return this.requests.claimForSending(ctx, dispatchRequestId, new Date(Date.now() + 60_000));
    }

    /** Removes the request row of a Fulfillment, to prove a missing record fails closed. */
    async deleteRequest(ctx: RequestContext, fulfillmentId: ID): Promise<void> {
        await this.connection.getRepository(ctx, DispatchRequest).delete({ fulfillmentId } as never);
    }
}

@VendurePlugin({ imports: [PluginCommonModule], providers: [DispatchTestToolsService] })
export class DispatchTestToolsPlugin {}
