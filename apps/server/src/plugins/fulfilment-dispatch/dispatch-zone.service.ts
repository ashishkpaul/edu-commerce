import { createHash } from 'crypto';

import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';

import { SELLER_CHANNEL_READER, SellerChannelReader } from '../fulfilment-contracts';
import { LOCAL_HUB_PROVIDER } from './constants';
import { validateReason, validateZoneInput, SaveDispatchZoneInput, ValidZone } from './dispatch-zone-validation';
import { DispatchAuditEntry } from './entities/dispatch-audit-entry.entity';
import { DispatchZoneConfig } from './entities/dispatch-zone-config.entity';

export const ZONE_AUDIT_SUBJECT = 'ZONE';
export type ZoneAuditAction = 'ZONE_CREATED' | 'ZONE_UPDATED' | 'ZONE_ENABLED' | 'ZONE_DISABLED';

/**
 * A compact, fixed-format summary for the audit trail (the audit columns hold 64 characters): on or off, the limits,
 * the number of pincodes and a short hash of the sorted pincode list. Codes and numbers only.
 */
export function zoneSummary(z: Pick<DispatchZoneConfig, 'enabled' | 'maxDistanceKm' | 'maxDeliveryAttempts' | 'acceptanceWindowMinutes' | 'maxPinAccuracyM' | 'pincodeAllowlist'>): string {
    const pins = [...z.pincodeAllowlist].sort();
    const hash = createHash('sha256').update(pins.join(',')).digest('hex').slice(0, 6);
    return `${z.enabled ? 'on' : 'off'};d=${z.maxDistanceKm};a=${z.maxDeliveryAttempts};w=${z.acceptanceWindowMinutes};p=${z.maxPinAccuracyM ?? '-'};n=${pins.length};h=${hash}`;
}

const UNKNOWN_CHANNEL = 'Unknown seller Channel.';
const BAD_REASON = 'A reason of 1 to 400 characters is required.';

/**
 * Operator-side zone configuration for the `local-hub` provider (ADR-017 section 8 item 3). The Channel is an explicit
 * argument here because the operator works across seller Channels, so it is checked first: an unknown Channel and a
 * non-seller Channel are refused with the same message. Every change writes one `DispatchAuditEntry` in the same
 * transaction; repeating a change already in force changes and audits nothing. A new zone is always created switched
 * off: switching on is a separate, audited step. Production behaviour stays unchanged until the global dispatch
 * switch is on and an operator enables a zone and approves a seller.
 */
@Injectable()
export class DispatchZoneService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly moduleRef: ModuleRef,
    ) {}

    /** Throws one uniform error for an unknown Channel, the default Channel and a Channel that is not a seller's. */
    async assertSellerChannel(ctx: RequestContext, channelId: ID): Promise<void> {
        let reader: SellerChannelReader | undefined;
        try {
            reader = this.moduleRef.get<SellerChannelReader>(SELLER_CHANNEL_READER, { strict: false });
        } catch {
            reader = undefined;
        }
        if (!reader || !(await reader.isSellerChannel(ctx, channelId as string | number))) {
            throw new UserInputError(UNKNOWN_CHANNEL);
        }
    }

    async list(ctx: RequestContext, channelId: ID): Promise<DispatchZoneConfig[]> {
        await this.assertSellerChannel(ctx, channelId);
        return this.connection.getRepository(ctx, DispatchZoneConfig).find({ where: { channelId, provider: LOCAL_HUB_PROVIDER }, order: { zoneCode: 'ASC' } });
    }

    async save(ctx: RequestContext, input: SaveDispatchZoneInput): Promise<DispatchZoneConfig> {
        await this.assertSellerChannel(ctx, input.channelId);
        const checked = validateZoneInput(input);
        if (!checked.ok) throw new UserInputError(`Invalid input: ${checked.fields.join(', ')}.`);
        const v = checked.value;
        const channelId = input.channelId as ID;

        return this.connection.withTransaction(ctx, async txCtx => {
            const repo = this.connection.getRepository(txCtx, DispatchZoneConfig);
            const where = { channelId, zoneCode: v.zoneCode, provider: LOCAL_HUB_PROVIDER };
            let row = await repo.findOne({ where, lock: { mode: 'pessimistic_write' } });
            let created = false;
            if (!row) {
                // First write for this zone: an insert that ignores a concurrent insert of the same zone, then a locked read.
                const result = await repo
                    .createQueryBuilder()
                    .insert()
                    .into(DispatchZoneConfig)
                    .values({ ...where, enabled: false, ...limits(v) })
                    .orIgnore()
                    .returning('id')
                    .execute();
                created = Array.isArray(result.raw) && result.raw.length > 0;
                row = await repo.findOneOrFail({ where, lock: { mode: 'pessimistic_write' } });
            }
            const before = created ? null : zoneSummary(row);
            if (!created) {
                Object.assign(row, limits(v));
            }
            const after = zoneSummary(row);
            if (!created && before === after) return row; // nothing changed: no write, no audit
            const saved = created ? row : await repo.save(row);
            await this.audit(txCtx, channelId, created ? 'ZONE_CREATED' : 'ZONE_UPDATED', v.zoneCode, before, after, v.reason);
            return saved;
        });
    }

    async setEnabled(ctx: RequestContext, channelId: ID, zoneCode: string, enabled: boolean, reason: string): Promise<DispatchZoneConfig> {
        await this.assertSellerChannel(ctx, channelId);
        const why = validateReason(reason);
        if (why === null) throw new UserInputError(BAD_REASON);
        return this.connection.withTransaction(ctx, async txCtx => {
            const repo = this.connection.getRepository(txCtx, DispatchZoneConfig);
            const row = await repo.findOne({ where: { channelId, zoneCode, provider: LOCAL_HUB_PROVIDER }, lock: { mode: 'pessimistic_write' } });
            if (!row) throw new UserInputError('Unknown zone.');
            if (row.enabled === enabled) return row;
            if (enabled && row.pincodeAllowlist.length === 0) throw new UserInputError('A zone cannot be enabled without pincodes.');
            const before = zoneSummary(row);
            row.enabled = enabled;
            const saved = await repo.save(row);
            await this.audit(txCtx, channelId, enabled ? 'ZONE_ENABLED' : 'ZONE_DISABLED', zoneCode, before, zoneSummary(saved), why);
            return saved;
        });
    }

    private async audit(ctx: RequestContext, channelId: ID, action: ZoneAuditAction, zoneCode: string, before: string | null, after: string, reason: string) {
        await this.connection.getRepository(ctx, DispatchAuditEntry).save(
            new DispatchAuditEntry({
                channelId,
                subject: ZONE_AUDIT_SUBJECT,
                action,
                actorUserId: ctx.activeUserId ?? null,
                previousValue: before,
                newValue: after,
                reason: `zone=${zoneCode}; ${reason}`.slice(0, 500),
            }),
        );
    }
}

function limits(v: ValidZone) {
    return {
        pincodeAllowlist: v.pincodeAllowlist,
        maxDistanceKm: v.maxDistanceKm,
        acceptanceWindowMinutes: v.acceptanceWindowMinutes,
        maxDeliveryAttempts: v.maxDeliveryAttempts,
        maxPinAccuracyM: v.maxPinAccuracyM,
    };
}
