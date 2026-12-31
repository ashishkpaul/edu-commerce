import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Order, RequestContext, ShippingLine, ShippingMethod, TransactionalConnection } from '@vendure/core';
import { In } from 'typeorm';
import { ModuleRef } from '@nestjs/core';

import { PICKUP_POINT_READER, PickupPointReader, PickupPointView } from '../fulfilment-contracts';
import { FULFILMENT_DISPATCH_PLUGIN_OPTIONS, LOCAL_HUB_PROVIDER } from './constants';
import { missingDropCoordinateResolver } from './drop-coordinate-resolver';
import { DispatchSellerEnrolment } from './entities/dispatch-seller-enrolment.entity';
import { DispatchZoneConfig } from './entities/dispatch-zone-config.entity';
import { decideEligibility, EligibilityDecision, EligibilityReason } from './eligibility/eligibility';
import { buildDispatchCreateRequest } from './eligibility/payload-builder';
import { FulfilmentDispatchPluginOptions } from './types';

export type EligibilityResult =
    | (Extract<EligibilityDecision, { ok: true }> & { orderId: Order['id'] })
    | { ok: false; reason: EligibilityReason; payloadErrors?: string[] };

/** Placeholders used only to prove the payload is valid before the real ids exist (they never leave this service). */
const VALIDATION_REQUEST_ID = 'dr_validation_only';
const VALIDATION_FULFILLMENT_ID = 'pending';

/**
 * Gathers the facts for a dispatch eligibility decision and applies `decideEligibility`. Read-only: it never writes,
 * never calls a provider, and never logs. The Channel is the active context's, which Vendure has already proved
 * contains the Order (`getOrdersFromLines`), so a request cannot name another seller's Channel.
 *
 * Cheapest first: when the global switch is off, or the Channel is not a seller's, it stops before reading anything.
 */
@Injectable()
export class DispatchEligibilityService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly moduleRef: ModuleRef,
        @Inject(FULFILMENT_DISPATCH_PLUGIN_OPTIONS) private readonly options: FulfilmentDispatchPluginOptions,
    ) {}

    async evaluate(ctx: RequestContext, orders: Order[], itemCount: number): Promise<EligibilityResult> {
        const dispatchEnabled = this.options.enabled === true;
        const channel = ctx.channel;
        const channelIsSeller = channel.code !== DEFAULT_CHANNEL_CODE && channel.sellerId != null;
        const base = { dispatchEnabled, channelIsSeller, orderCount: orders.length, shippingMethodMapped: false };

        if (!dispatchEnabled || !channelIsSeller || orders.length !== 1) {
            return this.finish(decideEligibility({ ...base, enabledZones: [], enrolment: null, pickup: null, dropPincode: null, dropCoordinate: null }));
        }
        const order = orders[0];

        const shippingMethodMapped = await this.shippingMethodIsMapped(ctx, order.id);
        if (!shippingMethodMapped) {
            return this.finish(decideEligibility({ ...base, enabledZones: [], enrolment: null, pickup: null, dropPincode: null, dropCoordinate: null }));
        }
        const zones = await this.connection.getRepository(ctx, DispatchZoneConfig).find({
            where: { channelId: ctx.channelId, provider: LOCAL_HUB_PROVIDER, enabled: true },
            order: { zoneCode: 'ASC' },
        });
        const enrolment = await this.connection.getRepository(ctx, DispatchSellerEnrolment).findOne({ where: { channelId: ctx.channelId } });
        const pickup = await this.readPickup(ctx);
        const dropPincode = (order.shippingAddress?.postalCode ?? '').trim() || null;
        const resolver = this.options.dropCoordinateResolver ?? missingDropCoordinateResolver;
        const dropCoordinate = await resolver.resolve(ctx, order);

        const decision = decideEligibility({
            ...base,
            shippingMethodMapped,
            enabledZones: zones.map(z => ({
                zoneCode: z.zoneCode,
                pincodeAllowlist: z.pincodeAllowlist,
                maxDistanceKm: z.maxDistanceKm,
                acceptanceWindowMinutes: z.acceptanceWindowMinutes,
                maxDeliveryAttempts: z.maxDeliveryAttempts,
            })),
            enrolment: enrolment
                ? { optedInAt: enrolment.optedInAt, approvedAt: enrolment.approvedAt, suspendedAt: enrolment.suspendedAt }
                : null,
            pickup,
            dropPincode,
            dropCoordinate,
        });
        if (!decision.ok) return this.finish(decision);

        // Step 9: the payload must satisfy the C1 contract validator before anything is created.
        const built = buildDispatchCreateRequest({
            dispatchRequestId: VALIDATION_REQUEST_ID,
            fulfillmentId: VALIDATION_FULFILLMENT_ID,
            orderId: order.id as string | number,
            pickup: pickup as PickupPointView,
            drop: order.shippingAddress ?? {},
            dropCoordinate: dropCoordinate as NonNullable<typeof dropCoordinate>,
            itemCount,
            acceptanceWindowMinutes: decision.zone.acceptanceWindowMinutes,
            maxDeliveryAttempts: decision.zone.maxDeliveryAttempts,
            requestedAt: new Date(),
        });
        if (!built.ok) return { ok: false, reason: 'PAYLOAD_INVALID', payloadErrors: built.errors };
        return { ...decision, orderId: order.id };
    }

    /**
     * ADR-017 section 8 item 1: the Order's shipping line must use a ShippingMethod mapped to this provider. Vendure
     * does not itself tie the handler chosen in `addFulfillmentToOrder` to the buyer's ShippingMethod, so the guard
     * does. Read-only and Vendure-native: it reads the Order's ShippingLines and their ShippingMethods' handler code.
     * It reads no price, total, rate or tax, and changes no ShippingMethod, checker, calculator or line. Fails
     * closed: no shipping line, a line with no method, or any line on another handler means "not mapped".
     */
    private async shippingMethodIsMapped(ctx: RequestContext, orderId: Order['id']): Promise<boolean> {
        const lines = await this.connection.getRepository(ctx, ShippingLine).find({
            where: { order: { id: orderId } },
            select: { id: true, shippingMethodId: true },
        });
        if (lines.length === 0) return false;
        const methodIds = Array.from(new Set(lines.map(l => l.shippingMethodId as Order['id'])));
        const methods = await this.connection.getRepository(ctx, ShippingMethod).find({
            where: { id: In(methodIds) },
            select: { id: true, fulfillmentHandlerCode: true },
        });
        // A line with no method, or a method that cannot be found, leaves the counts unequal: not mapped.
        return methods.length === methodIds.length && methods.every(m => m.fulfillmentHandlerCode === LOCAL_HUB_PROVIDER);
    }

    /** Used only where no check can have passed yet, so the decision is always a refusal. */
    private finish(decision: EligibilityDecision): EligibilityResult {
        if (decision.ok) throw new Error('Unreachable: eligibility cannot pass before its facts are read.');
        return decision;
    }

    /** The seller-marketplace implementation is found by token, never imported. No implementation means no pickup point. */
    private async readPickup(ctx: RequestContext): Promise<PickupPointView | null> {
        let reader: PickupPointReader;
        try {
            reader = this.moduleRef.get<PickupPointReader>(PICKUP_POINT_READER, { strict: false });
        } catch {
            return null;
        }
        return reader.readPickupPoint(ctx, ctx.channelId);
    }
}
