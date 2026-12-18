import { Injectable } from '@nestjs/common';
import { ChannelService, ForbiddenError, ID, RequestContext } from '@vendure/core';

/** Who is asking: the platform (Default Channel) sees every seller; a seller Channel sees only itself. */
export interface BbbViewScope {
    platform: boolean;
    /** The active Channel. For a seller this is the only Channel it may read. */
    channelId: ID;
}

/**
 * The one place that decides what a BBB request may see (ADR-001 rules 6 and 7, DEC-080). A Channel token only
 * selects the active Channel and Vendure has already checked the caller's permission on it; this adds the rule
 * that a seller Channel never reads another Channel, whatever ids the client sends.
 */
@Injectable()
export class BbbScopeService {
    constructor(private readonly channelService: ChannelService) {}

    async scope(ctx: RequestContext): Promise<BbbViewScope> {
        const defaultChannel = await this.channelService.getDefaultChannel(ctx);
        return { platform: String(defaultChannel.id) === String(ctx.channelId), channelId: ctx.channelId };
    }

    /** For operations that exist only for platform operations: servers and allowance corrections. */
    async requirePlatform(ctx: RequestContext): Promise<void> {
        if (!(await this.scope(ctx)).platform) {
            throw new ForbiddenError();
        }
    }
}
