import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { bbbAdminApiSchema } from '../api/bbb-schema';
import { bbbPermissions, manageBbbServersPermission, readBbbServersPermission } from '../permissions';

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return name === 'test' ? [] : sourceFiles(full);
        return /\.tsx?$/.test(name) ? [full] : [];
    });
}

const PLUGIN_DIR = join(__dirname, '..');
const PLUGINS_DIR = join(__dirname, '../..');

describe('BigBlueButtonPlugin wiring', () => {
    it('imports no other custom plugin', () => {
        const offenders: string[] = [];
        for (const file of sourceFiles(PLUGIN_DIR)) {
            for (const match of readFileSync(file, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)) {
                const target = join(file, '..', match[1]);
                const relative = match[1].startsWith('.') && target.startsWith(PLUGINS_DIR) && !target.startsWith(PLUGIN_DIR);
                if (relative || /plugins\/(seller-marketplace|razorpay-commerce|buyer-engagement|customer-avatar)/.test(match[1])) {
                    offenders.push(`${file}: ${match[1]}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('registers the two portal permissions with the plugin', () => {
        expect(bbbPermissions.map(p => p.Permission)).toEqual([
            readBbbServersPermission.Permission,
            manageBbbServersPermission.Permission,
        ]);
        expect(readBbbServersPermission.Permission).toBe('ReadBbbServers');
        expect(manageBbbServersPermission.Permission).toBe('ManageBbbServers');
        const pluginSource = readFileSync(join(PLUGIN_DIR, 'bigbluebutton.plugin.ts'), 'utf8');
        expect(pluginSource).toContain('...bbbPermissions');
    });

    it('the API type exposes hasSecret and no secret field', () => {
        const sdl = (bbbAdminApiSchema.loc?.source.body ?? '').replace(/\s+/g, ' ');
        const serverType = /type BbbServer \{([^}]*)\}/.exec(sdl)?.[1] ?? '';
        expect(serverType).toContain('hasSecret: Boolean!');
        expect(serverType.toLowerCase()).not.toContain('secretencrypted');
        expect(serverType).not.toMatch(/\bsecret\b/);
    });

    it('never grants the portal permissions to a seller Role', () => {
        const sellerDir = join(PLUGINS_DIR, 'seller-marketplace');
        const mentions = sourceFiles(sellerDir).filter(f => /ReadBbbServers|ManageBbbServers/.test(readFileSync(f, 'utf8')));
        expect(mentions).toEqual([]);
    });

    it('does not log secrets: no logger call in the plugin mentions a secret value', () => {
        for (const file of sourceFiles(PLUGIN_DIR)) {
            for (const line of readFileSync(file, 'utf8').split('\n')) {
                if (/Logger\.(info|warn|error|verbose|debug)\(/.test(line)) {
                    expect(line, file).not.toMatch(/secret(?!\s+replaced)|credentials|apiKey/i);
                }
            }
        }
    });
});
