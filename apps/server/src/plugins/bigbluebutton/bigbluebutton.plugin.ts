import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { BbbInviteService } from './access/bbb-invite.service';
import { BbbJoinRateLimiter } from './access/bbb-join-rate-limiter';
import { BbbRoomAccessService } from './access/bbb-room-access.service';
import { BbbRoomAvailabilityService } from './access/bbb-room-availability.service';
import { BbbSellerGateService } from './access/bbb-seller-gate.service';
import { BbbAllowanceService } from './allowance/bbb-allowance.service';
import { FreeRoomQuotaReader } from './allowance/free-room-quota.reader';
import { BbbCallbackController } from './callback/bbb-callback.controller';
import { BbbCallbackService } from './callback/bbb-callback.service';
import { BbbMeetingCompletionService } from './completion/bbb-meeting-completion.service';
import { BbbReconciliationService } from './completion/bbb-reconciliation.service';
import { BbbApiClient } from './client/bbb-api.client';
import { BbbAllowanceGrant } from './entities/bbb-allowance-grant.entity';
import { BbbUsageAdjustment } from './entities/bbb-usage-adjustment.entity';
import { BbbUsageLedgerEntry } from './entities/bbb-usage-ledger-entry.entity';
import { BbbFreeMeetingService } from './provisioning/bbb-free-meeting.service';
import { BbbFreeRoomService } from './provisioning/bbb-free-room.service';
import { BbbMeetingProvisionerService } from './provisioning/bbb-meeting-provisioner.service';
import {
    bbbFreeRoomBackfillScheduledTask,
    bbbMeetingReconciliationScheduledTask,
    bbbMeetingRecoveryScheduledTask,
} from './provisioning/scheduled-tasks';
import { SellerProvisionedFreeRoomSubscriber } from './provisioning/seller-provisioned.subscriber';

import { BbbFreeRoomSummaryResolver, BbbOperationsAdminResolver } from './api/bbb-operations-admin.resolver';
import { BbbRoomAccessAdminResolver } from './api/bbb-room-access-admin.resolver';
import { BbbRoomAccessShopResolver } from './api/bbb-room-access-shop.resolver';
import { BbbServerAdminResolver } from './api/bbb-server-admin.resolver';
import { bbbAdminApiSchema, bbbShopApiSchema } from './api/bbb-schema';
import {
    BigBlueButtonPluginOptions,
    ResolvedBigBlueButtonPluginOptions,
    resolveBigBlueButtonOptions,
} from './bigbluebutton.options';
import { BBB_PLUGIN_OPTIONS } from './constants';
import { BbbMeeting } from './entities/bbb-meeting.entity';
import { BbbRoom } from './entities/bbb-room.entity';
import { BbbRoomInvite } from './entities/bbb-room-invite.entity';
import { BbbServer } from './entities/bbb-server.entity';
import { BbbWebhookInbox } from './entities/bbb-webhook-inbox.entity';
import { bbbPermissions } from './permissions';
import { BbbScopeService } from './services/bbb-scope.service';
import { BbbChannelLabelReader, BbbOperationsService } from './services/bbb-operations.service';
import { BbbSecretCipherService } from './services/bbb-secret-cipher.service';
import { BbbServerService } from './services/bbb-server.service';
import { BbbStateService } from './services/bbb-state.service';

/**
 * BigBlueButton integration, release 1.0: the seller's free room (ADR-005, PLUGIN-ROADMAP section 3.4).
 * Holds the data model and its rules (BBB servers with an encrypted secret, rooms and meetings as guarded state
 * machines), the seller's free room, the daily and monthly allowance with its append-only usage ledger, and the
 * worker that creates the meeting on the BBB server, and (Task 14.4) the room-access policy, the moderator start
 * and join, and the invite link for one attendee. Task 14.5 adds the one completion path, the signed end callback with its inbox, and the reconciliation job.
 *
 * Imports nothing from another custom plugin. Cross-plugin messages go through `src/contracts`, and the
 * free-room caps are the runtime settings the seller plugin already owns (`marketplaceQuotas.*`).
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [
        BbbServer,
        BbbRoom,
        BbbRoomInvite,
        BbbMeeting,
        BbbAllowanceGrant,
        BbbUsageLedgerEntry,
        BbbUsageAdjustment,
        BbbWebhookInbox,
    ],
    providers: [
        {
            provide: BBB_PLUGIN_OPTIONS,
            useFactory: () => BigBlueButtonPlugin.options,
        },
        BbbSecretCipherService,
        BbbServerService,
        BbbStateService,
        BbbApiClient,
        FreeRoomQuotaReader,
        BbbAllowanceService,
        BbbFreeRoomService,
        BbbFreeMeetingService,
        BbbMeetingProvisionerService,
        SellerProvisionedFreeRoomSubscriber,
        BbbChannelLabelReader,
        BbbScopeService,
        BbbOperationsService,
        BbbSellerGateService,
        BbbJoinRateLimiter,
        BbbInviteService,
        BbbRoomAccessService,
        BbbRoomAvailabilityService,
        BbbMeetingCompletionService,
        BbbCallbackService,
        BbbReconciliationService,
    ],
    controllers: [BbbCallbackController],
    adminApiExtensions: {
        schema: bbbAdminApiSchema,
        resolvers: [BbbServerAdminResolver, BbbOperationsAdminResolver, BbbFreeRoomSummaryResolver, BbbRoomAccessAdminResolver],
    },
    shopApiExtensions: {
        schema: bbbShopApiSchema,
        resolvers: [BbbRoomAccessShopResolver],
    },
    configuration: config => {
        config.authOptions.customPermissions = [
            ...(config.authOptions.customPermissions ?? []),
            ...bbbPermissions,
        ];
        config.schedulerOptions.tasks = [
            ...(config.schedulerOptions.tasks ?? []),
            bbbFreeRoomBackfillScheduledTask,
            bbbMeetingRecoveryScheduledTask,
            bbbMeetingReconciliationScheduledTask,
        ];
        return config;
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '>=3.0.0',
})
export class BigBlueButtonPlugin {
    /** @internal */
    static options: ResolvedBigBlueButtonPluginOptions = resolveBigBlueButtonOptions();

    static init(options: BigBlueButtonPluginOptions = {}): Type<BigBlueButtonPlugin> {
        this.options = resolveBigBlueButtonOptions(options);
        return BigBlueButtonPlugin;
    }
}
