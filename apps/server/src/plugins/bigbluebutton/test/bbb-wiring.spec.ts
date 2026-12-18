import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { bbbAdminApiSchema } from '../api/bbb-schema';
import {
    bbbPermissions,
    manageBbbAllowancePermission,
    manageBbbServersPermission,
    readBbbRoomsPermission,
    readBbbServersPermission,
} from '../permissions';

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

    it('registers the four portal permissions with the plugin', () => {
        expect(bbbPermissions.map(p => p.Permission)).toEqual([
            readBbbServersPermission.Permission,
            manageBbbServersPermission.Permission,
            readBbbRoomsPermission.Permission,
            manageBbbAllowancePermission.Permission,
        ]);
        expect(readBbbServersPermission.Permission).toBe('ReadBbbServers');
        expect(manageBbbServersPermission.Permission).toBe('ManageBbbServers');
        expect(readBbbRoomsPermission.Permission).toBe('ReadBbbRooms');
        expect(manageBbbAllowancePermission.Permission).toBe('ManageBbbAllowance');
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

    it('names BBB permissions in the seller plugin only through the contracts, never as literals (DEC-080)', () => {
        const sellerDir = join(PLUGINS_DIR, 'seller-marketplace');
        const mentions = sourceFiles(sellerDir)
            .filter(f => !f.includes('/test/'))
            .filter(f => {
                const code = readFileSync(f, 'utf8')
                    .split('\n')
                    .filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line))
                    .join('\n');
                return /ReadBbbServers|ManageBbbServers|ReadBbbRooms|ManageBbbAllowance/.test(code);
            });
        expect(mentions).toEqual([]);
    });

    it('guards every Admin API query, mutation and field of the plugin with a portal permission', () => {
        for (const file of ['bbb-server-admin.resolver.ts', 'bbb-operations-admin.resolver.ts']) {
            const lines = readFileSync(join(PLUGIN_DIR, 'api', file), 'utf8').split('\n');
            let handlers = 0;
            lines.forEach((line, index) => {
                if (!/^\s*@(Query|Mutation|ResolveField)\(/.test(line)) return;
                handlers += 1;
                const nearby = lines.slice(Math.max(0, index - 3), index + 4).join('\n');
                expect(nearby, `${file}:${index + 1}`).toMatch(/@Allow\((read|manage)Bbb(Servers|Rooms|Allowance)Permission\.Permission\)/);
            });
            expect(handlers, file).toBeGreaterThan(0);
        }
    });

    it('refuses every server handler outside the Default Channel, in addition to the permission', () => {
        const source = readFileSync(join(PLUGIN_DIR, 'api/bbb-server-admin.resolver.ts'), 'utf8');
        const handlers = source.match(/^\s*@(Query|Mutation)\(/gm) ?? [];
        const guards = source.match(/await this\.scopes\.requirePlatform\(ctx\)/g) ?? [];
        expect(handlers.length).toBeGreaterThan(0);
        expect(guards.length).toBe(handlers.length);
    });

    it('uses the permission names from contracts, so the seller plugin and this plugin cannot drift', () => {
        const source = readFileSync(join(PLUGIN_DIR, 'permissions.ts'), 'utf8');
        expect(source).toContain('BBB_PERMISSION_NAMES');
        expect(source).not.toMatch(/name: '(Read|Manage)Bbb/);
    });

    it('registers its Dashboard extension and keeps it to portal-only menu items', () => {
        const pluginSource = readFileSync(join(PLUGIN_DIR, 'bigbluebutton.plugin.ts'), 'utf8');
        expect(pluginSource).toContain("dashboard: './dashboard/index.tsx'");
        const routes = readFileSync(join(PLUGIN_DIR, 'dashboard/routes.tsx'), 'utf8');
        expect(routes.match(/requiresPermission: \['(ReadBbbRooms|ReadBbbServers)'\]/g)).toHaveLength(3);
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
