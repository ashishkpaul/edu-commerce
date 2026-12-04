import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

import {
    Injector,
    Logger,
    RequestContext,
} from '@vendure/core';
import { TemplateLoader, LoadTemplateInput, Partial } from '@vendure/email-plugin';

const loggerCtx = 'EmailTemplateLoader';

const CHANNEL_CODE_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export class MarketplaceTemplateLoader implements TemplateLoader {
    private readonly channelRoot: string;
    private readonly marketplaceRoot: string;
    private readonly defaultRoot: string;

    constructor(
        channelRoot: string,
        marketplaceRoot: string,
        defaultRoot: string,
    ) {
        this.channelRoot = channelRoot;
        this.marketplaceRoot = marketplaceRoot;
        this.defaultRoot = defaultRoot;
    }

    async loadTemplate(
        injector: Injector,
        ctx: RequestContext,
        input: LoadTemplateInput,
    ): Promise<string> {
        const { type, templateName = 'body.hbs', templateVars } = input;
        const channelCode = ctx.channel?.code ? String(ctx.channel.code) : undefined;

        const resolvedPath = this.resolveTemplatePath(type, templateName, channelCode);
        if (!resolvedPath) {
            throw new Error(
                `Email template not found: "${type}/${templateName}". ` +
                `Searched channel override, marketplace fallback, and platform default.`,
            );
        }

        let templateSource: string;
        try {
            templateSource = readFileSync(resolvedPath, 'utf-8');
        } catch (err) {
            Logger.error(
                `Failed to read email template "${type}/${templateName}" from ${resolvedPath}: ${err}`,
                loggerCtx,
            );
            throw new Error(`Email template "${type}/${templateName}" could not be loaded.`);
        }

        // Return raw template content. Vendure's HandlebarsMjmlGenerator
        // performs Handlebars/MJML compilation downstream.
        return templateSource;
    }

    async loadPartials?(): Promise<Partial[]> {
        const partials: Partial[] = [];
        const partialNames = ['header', 'footer'];

        for (const name of partialNames) {
            const path = join(
                this.marketplaceRoot,
                'partials',
                `${name}.hbs`,
            );
            if (existsSync(path)) {
                try {
                    const source = readFileSync(path, 'utf-8');
                    partials.push({ name, content: source });
                    Logger.verbose(
                        `Registered email partial: ${name}`,
                        loggerCtx,
                    );
                } catch (err) {
                    Logger.warn(
                        `Failed to load email partial "${name}" from ${path}: ${err}`,
                        loggerCtx,
                    );
                }
            } else {
                Logger.warn(
                    `Email partial not found: ${path}`,
                    loggerCtx,
                );
            }
        }

        return partials;
    }

    private resolveTemplatePath(
        type: string,
        templateName: string,
        channelCode?: string,
    ): string | null {
        // 1. Channel-specific override
        if (channelCode && this.isValidChannelCode(channelCode)) {
            const channelPath = join(
                this.channelRoot,
                channelCode,
                type,
                templateName,
            );
            if (existsSync(channelPath)) {
                Logger.verbose(
                    `Using channel-specific email template: ${type}/${templateName} for channel=${channelCode}`,
                    loggerCtx,
                );
                return channelPath;
            }
        }

        // 2. Marketplace fallback
        const marketplacePath = join(
            this.marketplaceRoot,
            type,
            templateName,
        );
        if (existsSync(marketplacePath)) {
            if (channelCode) {
                Logger.verbose(
                    `Using marketplace email template fallback: ${type}/${templateName} for channel=${channelCode}`,
                    loggerCtx,
                );
            }
            return marketplacePath;
        }

        // 3. Platform default
        const defaultPath = join(this.defaultRoot, type, templateName);
        if (existsSync(defaultPath)) {
            if (channelCode) {
                Logger.verbose(
                    `Using platform default email template fallback: ${type}/${templateName} for channel=${channelCode}`,
                    loggerCtx,
                );
            }
            return defaultPath;
        }

        return null;
    }

    private isValidChannelCode(channelCode: string): boolean {
        if (!channelCode || channelCode.length === 0) {
            return false;
        }
        if (
            channelCode.includes('..') ||
            channelCode.includes('/') ||
            channelCode.includes('\\')
        ) {
            Logger.warn(
                `Unsafe channel code rejected for template path: ${channelCode}`,
                loggerCtx,
            );
            return false;
        }
        return CHANNEL_CODE_PATTERN.test(channelCode);
    }
}