import { PluginCommonModule, Type, VendurePlugin } from '@vendure/core';

import { BbbServerAdminResolver } from './api/bbb-server-admin.resolver';
import { bbbAdminApiSchema } from './api/bbb-schema';
import {
    BigBlueButtonPluginOptions,
    ResolvedBigBlueButtonPluginOptions,
    resolveBigBlueButtonOptions,
} from './bigbluebutton.options';
import { BBB_PLUGIN_OPTIONS } from './constants';
import { BbbMeeting } from './entities/bbb-meeting.entity';
import { BbbRoom } from './entities/bbb-room.entity';
import { BbbServer } from './entities/bbb-server.entity';
import { bbbPermissions } from './permissions';
import { BbbSecretCipherService } from './services/bbb-secret-cipher.service';
import { BbbServerService } from './services/bbb-server.service';
import { BbbStateService } from './services/bbb-state.service';

/**
 * BigBlueButton integration, release 1.0: the seller's free room (ADR-005, PLUGIN-ROADMAP section 3.4).
 * This first part holds the data model and its rules: BBB servers with an encrypted secret, rooms and
 * meetings as guarded state machines with an optimistic version, and the portal API for servers.
 * The free room itself, the allowance and the BBB calls arrive in the following tasks (AI-GUIDE 14.2 to 14.5).
 *
 * Imports nothing from another custom plugin. Cross-plugin messages go through `src/contracts`, and the
 * free-room caps are the runtime settings the seller plugin already owns (`marketplaceQuotas.*`).
 *
 * @category Plugin
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [BbbServer, BbbRoom, BbbMeeting],
    providers: [
        {
            provide: BBB_PLUGIN_OPTIONS,
            useFactory: () => BigBlueButtonPlugin.options,
        },
        BbbSecretCipherService,
        BbbServerService,
        BbbStateService,
    ],
    adminApiExtensions: {
        schema: bbbAdminApiSchema,
        resolvers: [BbbServerAdminResolver],
    },
    configuration: config => {
        config.authOptions.customPermissions = [
            ...(config.authOptions.customPermissions ?? []),
            ...bbbPermissions,
        ];
        return config;
    },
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
