import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext, TransactionalConnection, Transaction, UserInputError } from '@vendure/core';

import { LOCAL_HUB_PROVIDER } from '../constants';
import { describe as enrolmentStatus, DispatchEnrolmentService } from '../dispatch-enrolment.service';
import { validateReason, SaveDispatchZoneInput } from '../dispatch-zone-validation';
import { DispatchZoneService } from '../dispatch-zone.service';
import { DispatchAuditEntry } from '../entities/dispatch-audit-entry.entity';
import { DispatchSellerEnrolment } from '../entities/dispatch-seller-enrolment.entity';
import { DispatchZoneConfig } from '../entities/dispatch-zone-config.entity';
import { manageDispatchPlatformPermission, manageSellerDispatchPermission } from '../permissions';

const BAD_REASON = 'A reason of 1 to 400 characters is required.';
const MAX_PAGE = 100;

type EnrolmentStatus = 'NONE' | 'OPTED_IN' | 'APPROVED_ONLY' | 'ACTIVE' | 'SUSPENDED';

function enrolmentView(channelId: ID, row: DispatchSellerEnrolment | null) {
    const source = row ?? { optedInAt: null, approvedAt: null, suspendedAt: null };
    return {
        channelId,
        status: enrolmentStatus(source) as EnrolmentStatus,
        optedInAt: source.optedInAt,
        approvedAt: source.approvedAt,
        suspendedAt: source.suspendedAt,
    };
}

const page = (skip?: number | null, take?: number | null) => ({
    skip: Math.max(0, Math.floor(skip ?? 0)),
    take: Math.min(MAX_PAGE, Math.max(1, Math.floor(take ?? 25))),
});

/**
 * Admin API only. Platform operators work across seller Channels and pass the Channel explicitly; it is checked to be
 * a seller Channel before anything is read or written. Permissions are enforced here, in the resolver.
 */
@Resolver()
export class DispatchPlatformAdminResolver {
    constructor(
        private readonly zones: DispatchZoneService,
        private readonly enrolment: DispatchEnrolmentService,
        private readonly connection: TransactionalConnection,
    ) {}

    @Query()
    @Allow(manageDispatchPlatformPermission.Permission)
    dispatchZones(@Ctx() ctx: RequestContext, @Args('channelId') channelId: ID) {
        return this.zones.list(ctx, channelId);
    }

    @Query()
    @Allow(manageDispatchPlatformPermission.Permission)
    async dispatchEnrolments(
        @Ctx() ctx: RequestContext,
        @Args('status') status?: EnrolmentStatus | null,
        @Args('skip') skip?: number | null,
        @Args('take') take?: number | null,
    ) {
        const { skip: s, take: t } = page(skip, take);
        const qb = this.connection.getRepository(ctx, DispatchSellerEnrolment).createQueryBuilder('e');
        switch (status) {
            case 'SUSPENDED':
                qb.where('e.suspendedAt IS NOT NULL');
                break;
            case 'ACTIVE':
                qb.where('e.suspendedAt IS NULL AND e.optedInAt IS NOT NULL AND e.approvedAt IS NOT NULL');
                break;
            case 'OPTED_IN':
                qb.where('e.suspendedAt IS NULL AND e.optedInAt IS NOT NULL AND e.approvedAt IS NULL');
                break;
            case 'APPROVED_ONLY':
                qb.where('e.suspendedAt IS NULL AND e.optedInAt IS NULL AND e.approvedAt IS NOT NULL');
                break;
            default:
                break;
        }
        const [rows, totalItems] = await qb.orderBy('e.id', 'ASC').skip(s).take(t).getManyAndCount();
        return { items: rows.map(r => enrolmentView(r.channelId, r)), totalItems };
    }

    @Query()
    @Allow(manageDispatchPlatformPermission.Permission)
    async dispatchAuditRecords(
        @Ctx() ctx: RequestContext,
        @Args('channelId') channelId: ID,
        @Args('skip') skip?: number | null,
        @Args('take') take?: number | null,
    ) {
        await this.zones.assertSellerChannel(ctx, channelId);
        const { skip: s, take: t } = page(skip, take);
        const [items, totalItems] = await this.connection
            .getRepository(ctx, DispatchAuditEntry)
            .findAndCount({ where: { channelId }, order: { id: 'DESC' }, skip: s, take: t });
        return { items, totalItems };
    }

    @Transaction()
    @Mutation()
    @Allow(manageDispatchPlatformPermission.Permission)
    saveDispatchZone(@Ctx() ctx: RequestContext, @Args('input') input: SaveDispatchZoneInput) {
        return this.zones.save(ctx, input);
    }

    @Transaction()
    @Mutation()
    @Allow(manageDispatchPlatformPermission.Permission)
    setDispatchZoneEnabled(
        @Ctx() ctx: RequestContext,
        @Args('channelId') channelId: ID,
        @Args('zoneCode') zoneCode: string,
        @Args('enabled') enabled: boolean,
        @Args('reason') reason: string,
    ) {
        return this.zones.setEnabled(ctx, channelId, zoneCode, enabled, reason);
    }

    @Transaction()
    @Mutation()
    @Allow(manageDispatchPlatformPermission.Permission)
    async approveDispatchSeller(@Ctx() ctx: RequestContext, @Args('channelId') channelId: ID, @Args('reason') reason: string) {
        return this.change(ctx, channelId, reason, (why) => this.enrolment.approve(ctx, channelId, why));
    }

    @Transaction()
    @Mutation()
    @Allow(manageDispatchPlatformPermission.Permission)
    async suspendDispatchSeller(@Ctx() ctx: RequestContext, @Args('channelId') channelId: ID, @Args('reason') reason: string) {
        return this.change(ctx, channelId, reason, (why) => this.enrolment.suspend(ctx, channelId, why));
    }

    @Transaction()
    @Mutation()
    @Allow(manageDispatchPlatformPermission.Permission)
    async reinstateDispatchSeller(@Ctx() ctx: RequestContext, @Args('channelId') channelId: ID, @Args('reason') reason: string) {
        return this.change(ctx, channelId, reason, (why) => this.enrolment.reinstate(ctx, channelId, why));
    }

    private async change(ctx: RequestContext, channelId: ID, reason: string, run: (why: string) => Promise<DispatchSellerEnrolment>) {
        await this.zones.assertSellerChannel(ctx, channelId);
        const why = validateReason(reason);
        if (why === null) throw new UserInputError(BAD_REASON);
        const row = await run(why);
        return enrolmentView(channelId, row);
    }
}

/**
 * The seller side. The Channel is always the active Channel of the request, never client input, so a seller cannot
 * address another seller's settings. The default Channel and a non-seller Channel are refused like an unknown one.
 */
@Resolver()
export class DispatchSellerAdminResolver {
    constructor(
        private readonly zones: DispatchZoneService,
        private readonly enrolment: DispatchEnrolmentService,
        private readonly connection: TransactionalConnection,
    ) {}

    @Query()
    @Allow(manageSellerDispatchPermission.Permission)
    async myDispatchStatus(@Ctx() ctx: RequestContext) {
        const channelId = ctx.channelId;
        await this.zones.assertSellerChannel(ctx, channelId);
        const row = await this.connection.getRepository(ctx, DispatchSellerEnrolment).findOne({ where: { channelId } });
        const zones = await this.connection
            .getRepository(ctx, DispatchZoneConfig)
            .find({ where: { channelId, provider: LOCAL_HUB_PROVIDER, enabled: true }, order: { zoneCode: 'ASC' } });
        return { status: enrolmentView(channelId, row).status, enabledZoneCodes: zones.map(z => z.zoneCode) };
    }

    @Transaction()
    @Mutation()
    @Allow(manageSellerDispatchPermission.Permission)
    async optInToDispatch(@Ctx() ctx: RequestContext, @Args('reason') reason?: string | null) {
        const channelId = ctx.channelId;
        await this.zones.assertSellerChannel(ctx, channelId);
        const why = reason == null || reason.trim() === '' ? undefined : (validateReason(reason) ?? undefined);
        if (reason != null && reason.trim() !== '' && why === undefined) throw new UserInputError(BAD_REASON);
        const row = await this.enrolment.optIn(ctx, channelId, why);
        return enrolmentView(channelId, row);
    }
}
