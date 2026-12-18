import { DeepPartial, EntityId, ID, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * The invite link for the one attendee of a free room (ADR-005: "the seller can invite one person").
 *
 * Only a SHA-256 hash of the token is stored; the token itself is shown once, when the seller creates the invite
 * (it has 256 bits of randomness, so a plain hash is enough and cannot be brute-forced). A room has at most one
 * usable invite: creating a new one revokes the older ones, so a leaked link stops working when the seller sends
 * a fresh one. `useCount` counts join URLs issued, up to `maxUses`, so a dropped connection can rejoin but a
 * forwarded link cannot be used for ever. BBB's own seat limit (2) is the final backstop.
 */
@Entity('bbb_room_invite')
@Index('IDX_bbb_room_invite_token', ['tokenHash'], { unique: true })
@Index('IDX_bbb_room_invite_room', ['roomId'])
export class BbbRoomInvite extends VendureEntity {
    constructor(input?: DeepPartial<BbbRoomInvite>) {
        super(input);
    }

    @EntityId()
    roomId: ID;

    @EntityId()
    channelId: ID;

    @Column({ type: 'varchar', length: 64 })
    tokenHash: string;

    @Column({ type: 'timestamp' })
    expiresAt: Date;

    @Column({ type: 'timestamp', nullable: true })
    revokedAt: Date | null;

    @Column({ type: 'int', default: 0 })
    useCount: number;

    @Column({ type: 'int', default: 3 })
    maxUses: number;

    /** The Vendure user that created it, for the audit trail. */
    @EntityId({ nullable: true })
    createdByUserId: ID | null;
}
