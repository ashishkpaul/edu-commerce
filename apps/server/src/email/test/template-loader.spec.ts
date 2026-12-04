import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

import { MarketplaceTemplateLoader } from '../configuration/email.template-loader';

describe('MarketplaceTemplateLoader', () => {
    const testDir = join(tmpdir(), 'saa9vi-email-test-' + Date.now());
    const channelRoot = join(testDir, 'channel');
    const marketplaceRoot = join(testDir, 'marketplace');
    const defaultRoot = join(testDir, 'default');

    beforeEach(() => {
        mkdirSync(channelRoot, { recursive: true });
        mkdirSync(marketplaceRoot, { recursive: true });
        mkdirSync(defaultRoot, { recursive: true });
        mkdirSync(join(marketplaceRoot, 'seller-registration'), { recursive: true });
        mkdirSync(join(marketplaceRoot, 'seller-approved'), { recursive: true });
        mkdirSync(join(marketplaceRoot, 'nonexistent'), { recursive: true });
        mkdirSync(join(defaultRoot, 'seller-approved'), { recursive: true });
        mkdirSync(join(channelRoot, 'acme-corp', 'seller-registration'), { recursive: true });
    });

    afterEach(() => {
        rmSync(testDir, { recursive: true, force: true });
    });

    it('should resolve marketplace fallback template', async () => {
        writeFileSync(
            join(marketplaceRoot, 'seller-registration', 'body.hbs'),
            'Hello {{ sellerName }}',
        );
        const loader = new MarketplaceTemplateLoader(channelRoot, marketplaceRoot, defaultRoot);
        const result = await loader.loadTemplate(
            {} as any,
            {} as any,
            { type: 'seller-registration', templateName: 'body.hbs', templateVars: { sellerName: 'John' } },
        );
        expect(result).toContain('Hello {{ sellerName }}');
    });

    it('should resolve channel-specific override before marketplace fallback', async () => {
        writeFileSync(
            join(marketplaceRoot, 'seller-registration', 'body.hbs'),
            'Marketplace template',
        );
        writeFileSync(
            join(channelRoot, 'acme-corp', 'seller-registration', 'body.hbs'),
            'Channel template',
        );
        const loader = new MarketplaceTemplateLoader(channelRoot, marketplaceRoot, defaultRoot);
        const result = await loader.loadTemplate(
            {} as any,
            { channel: { code: 'acme-corp' } } as any,
            { type: 'seller-registration', templateName: 'body.hbs', templateVars: {} },
        );
        expect(result).toContain('Channel template');
    });

    it('should fall back to platform default when marketplace missing', async () => {
        writeFileSync(join(defaultRoot, 'seller-approved', 'body.hbs'), 'Default template');
        const loader = new MarketplaceTemplateLoader(channelRoot, marketplaceRoot, defaultRoot);
        const result = await loader.loadTemplate(
            {} as any,
            {} as any,
            { type: 'seller-approved', templateName: 'body.hbs', templateVars: {} },
        );
        expect(result).toContain('Default template');
    });

    it('should respect templateName parameter', async () => {
        writeFileSync(
            join(marketplaceRoot, 'seller-registration', 'custom.hbs'),
            'Custom template name',
        );
        const loader = new MarketplaceTemplateLoader(channelRoot, marketplaceRoot, defaultRoot);
        const result = await loader.loadTemplate(
            {} as any,
            {} as any,
            { type: 'seller-registration', templateName: 'custom.hbs', templateVars: {} },
        );
        expect(result).toContain('Custom template name');
    });

    it('should throw when template not found', async () => {
        const loader = new MarketplaceTemplateLoader(channelRoot, marketplaceRoot, defaultRoot);
        await expect(
            loader.loadTemplate(
                {} as any,
                {} as any,
                { type: 'nonexistent', templateName: 'body.hbs', templateVars: {} },
            ),
        ).rejects.toThrow('Email template not found');
    });

    it('should reject unsafe channel codes with path traversal', async () => {
        writeFileSync(
            join(marketplaceRoot, 'seller-registration', 'body.hbs'),
            'Fallback template',
        );
        const loader = new MarketplaceTemplateLoader(channelRoot, marketplaceRoot, defaultRoot);
        // Channel code with path traversal should be rejected, falling back to marketplace
        const result = await loader.loadTemplate(
            {} as any,
            { channel: { code: '../../../etc/passwd' } } as any,
            { type: 'seller-registration', templateName: 'body.hbs', templateVars: {} },
        );
        expect(result).toContain('Fallback template');
    });
});