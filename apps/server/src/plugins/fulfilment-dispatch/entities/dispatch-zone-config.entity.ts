import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * Per-zone dispatch settings (ADR-017 section 8 item 3, ADR-020 section 1): the one place where a zone is
 * switched on, and the kill switch (`enabled = false` stops new dispatches in that zone at once; in-flight
 * Fulfillments continue). The table exists whether or not dispatch is on, so migrations never depend on a flag.
 *
 * Every value that is a number is a setting here, not a constant. `enabled` defaults to `false`, and nothing
 * reads or writes this entity yet: there is no API, handler, worker or Dashboard page in this foundation.
 *
 * The distance check runs in the dispatch job (coordinates exist only then). Pincodes here are the explicit
 * pilot allowlist, never a whole district or ADR-016 estimate zone.
 */
@Entity('dispatch_zone_config')
@Index('UQ_dispatch_zone_config_channel_zone', ['channelId', 'zoneCode'], { unique: true })
export class DispatchZoneConfig extends VendureEntity {
    constructor(input?: DeepPartial<DispatchZoneConfig>) {
        super(input);
    }

    /**
     * The Channel whose orders this zone serves. A scalar column (no TypeORM relation), declared with
     * `@EntityId()` so it follows the configured ID strategy like the other plugin entities. Ownership is
     * always taken from the active RequestContext, never from client input.
     */
    @Index('IDX_dispatch_zone_config_channel')
    @EntityId()
    channelId: ID;

    /** Stable operator-facing code for the zone, unique within the Channel. */
    @Column({ type: 'varchar', length: 64 })
    zoneCode: string;

    /** Provider handler code, for example `local-hub` (ADR-017 section 2). */
    @Column({ type: 'varchar', length: 64, default: 'local-hub' })
    provider: string;

    /** Zone kill switch. Off by default. */
    @Column({ type: 'boolean', default: false })
    enabled: boolean;

    /** Explicit pincode allowlist: both the seller's pickup pincode and the buyer's drop pincode must be on it. */
    @Column({ type: 'varchar', length: 6, array: true, default: () => "'{}'" })
    pincodeAllowlist: string[];

    /** Straight-line trip cap in km (ADR-017 section 8 item 1 default 7). */
    @Column({ type: 'int', default: 7 })
    maxDistanceKm: number;

    /** Rider acceptance window in minutes (section 8 item 4 default 10). */
    @Column({ type: 'int', default: 10 })
    acceptanceWindowMinutes: number;

    /** Maximum delivery attempts, range 1 to 3 (section 8 item 7 default 2). */
    @Column({ type: 'int', default: 2 })
    maxDeliveryAttempts: number;

    /** Worst accepted buyer-pin accuracy in metres for the blocking proximity check; unset until pilot data sets it (item 6). */
    @Column({ type: 'int', nullable: true })
    maxPinAccuracyM: number | null;
}
