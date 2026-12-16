import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext, Transaction } from '@vendure/core';

import { manageBbbServersPermission, readBbbServersPermission } from '../permissions';
import {
    BbbServerService,
    BbbServerView,
    CreateBbbServerInput,
    UpdateBbbServerInput,
} from '../services/bbb-server.service';

@Resolver()
export class BbbServerAdminResolver {
    constructor(private readonly serverService: BbbServerService) {}

    @Query()
    @Allow(readBbbServersPermission.Permission)
    bbbServers(@Ctx() ctx: RequestContext): Promise<BbbServerView[]> {
        return this.serverService.list(ctx);
    }

    @Query()
    @Allow(readBbbServersPermission.Permission)
    bbbServer(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<BbbServerView | undefined> {
        return this.serverService.get(ctx, args.id);
    }

    @Transaction()
    @Mutation()
    @Allow(manageBbbServersPermission.Permission)
    createBbbServer(
        @Ctx() ctx: RequestContext,
        @Args() args: { input: CreateBbbServerInput },
    ): Promise<BbbServerView> {
        return this.serverService.create(ctx, args.input);
    }

    @Transaction()
    @Mutation()
    @Allow(manageBbbServersPermission.Permission)
    updateBbbServer(
        @Ctx() ctx: RequestContext,
        @Args() args: { input: UpdateBbbServerInput },
    ): Promise<BbbServerView> {
        return this.serverService.update(ctx, args.input);
    }

    @Transaction()
    @Mutation()
    @Allow(manageBbbServersPermission.Permission)
    setBbbServerSecret(
        @Ctx() ctx: RequestContext,
        @Args() args: { id: ID; secret: string },
    ): Promise<BbbServerView> {
        return this.serverService.setSecret(ctx, args.id, args.secret);
    }
}
