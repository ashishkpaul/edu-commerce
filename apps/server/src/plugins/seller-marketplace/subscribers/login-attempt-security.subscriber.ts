import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { AttemptedLoginEvent, EventBus, Logger } from '@vendure/core';
import { Subscription } from 'rxjs';

import { SELLER_MARKETPLACE_PLUGIN_OPTIONS } from '../constants';
import { MarketplaceRateLimitGuard } from '../guards/marketplace-rate-limit.guard';
import { ResolvedSellerMarketplacePluginOptions } from '../seller-marketplace.options';

const loggerCtx = 'LoginAttemptSecurity';

/**
 * Monitors AttemptedLoginEvent across Shop and Admin APIs for brute-force
 * detection and alerting (Vendure Security Guide).
 */
@Injectable()
export class LoginAttemptSecuritySubscriber implements OnModuleInit, OnModuleDestroy {
    private subscription?: Subscription;

    constructor(
        private readonly eventBus: EventBus,
        private readonly rateLimitGuard: MarketplaceRateLimitGuard,
        @Inject(SELLER_MARKETPLACE_PLUGIN_OPTIONS)
        private readonly options: ResolvedSellerMarketplacePluginOptions,
    ) {}

    onModuleInit(): void {
        this.subscription = this.eventBus
            .ofType(AttemptedLoginEvent)
            .subscribe(event => this.handleAttemptedLogin(event));
    }

    onModuleDestroy(): void {
        this.subscription?.unsubscribe();
    }

    private handleAttemptedLogin(event: AttemptedLoginEvent): void {
        const ip = event.ctx.req?.ip ?? 'unknown';
        const identifier = event.identifier?.trim().toLowerCase() ?? 'unknown';
        const apiType = event.ctx.apiType;

        try {
            this.rateLimitGuard.assertAllowed(
                `login-attempt:${apiType}:ip`,
                ip,
                this.options.rateLimits.loginAttempt,
            );
            if (identifier !== 'unknown') {
                this.rateLimitGuard.assertAllowed(
                    `login-attempt:${apiType}:id`,
                    identifier,
                    this.options.rateLimits.loginAttempt,
                );
            }
        } catch {
            Logger.warn(
                `High login attempt volume detected on ${apiType} API (strategy=${event.strategy}, ip=${ip}, identifier=${identifier})`,
                loggerCtx,
            );
        }
    }
}
