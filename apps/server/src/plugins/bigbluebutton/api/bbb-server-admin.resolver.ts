import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, RequestContext, Transaction } from '@vendure/core';

import { manageBbbServersPermission, readBbbServersPermission } from '../permissions';
import { BbbScopeService } from '../services/bbb-scope.service';
import {
    BbbServerService,
    BbbServerView,
    CreateBbbServerInput,
    UpdateBbbServerInput,
} from '../services/bbb-server.service';

@Resolver()
export class BbbServerAdminResolver {
    constructor(
        private readonly serverService: BbbServerService,
        private readonly scopes: BbbScopeService,
    ) {}

    @Query()
    @Allow(readBbbServersPermission.Permission)
    async bbbServers(@Ctx() ctx: RequestContext): Promise<BbbServerView[]> {
        await this.scopes.requirePlatform(ctx);
        return this.serverService.list(ctx);
    }

    @Query()
    @Allow(readBbbServersPermission.Permission)
    async bbbServer(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<BbbServerView | undefined> {
        await this.scopes.requirePlatform(ctx);
        return this.serverService.get(ctx, args.id);
    }

    @Transaction()
    @Mutation()
    @Allow(manageBbbServersPermission.Permission)
    async createBbbServer(
        @Ctx() ctx: RequestContext,
        @Args() args: { input: CreateBbbServerInput },
    ): Promise<BbbServerView> {
        await this.scopes.requirePlatform(ctx);
        return this.serverService.create(ctx, args.input);
    }

    @Transaction()
    @Mutation()
    @Allow(manageBbbServersPermission.Permission)
    async updateBbbServer(
        @Ctx() ctx: RequestContext,
        @Args() args: { input: UpdateBbbServerInput },
    ): Promise<BbbServerView> {
        await this.scopes.requirePlatform(ctx);
        return this.serverService.update(ctx, args.input);
    }

    @Transaction()
    @Mutation()
    @Allow(manageBbbServersPermission.Permission)
    async setBbbServerSecret(
        @Ctx() ctx: RequestContext,
        @Args() args: { id: ID; secret: string },
    ): Promise<BbbServerView> {
        await this.scopes.requirePlatform(ctx);
        return this.serverService.setSecret(ctx, args.id, args.secret);
    }
}
