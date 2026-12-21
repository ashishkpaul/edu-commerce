import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

import { describe, expect, it } from 'vitest';

import { bbbAdminApiSchema } from '../api/bbb-schema';
import {
    bbbPermissions,
    manageBbbAllowancePermission,
    manageBbbRoomPermission,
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
    it('every production call of the completion function states where the end time came from', () => {
        const offenders: string[] = [];
        for (const file of sourceFiles(PLUGIN_DIR)) {
            const source = readFileSync(file, 'utf8');
            for (const match of source.matchAll(/completion\.complete\(([^;]*?)\);/gs)) {
                if (!match[1].includes('endBasis')) offenders.push(file);
            }
            for (const match of source.matchAll(/this\.finish\(ctx, meeting, [^;]*?\);/gs)) {
                if (!/'(SCHEDULED_END|RECONCILIATION_TIME|BBB_END_TIME)'/.test(match[0]) && !match[0].includes('endBasis')) offenders.push(file);
            }
        }
        expect(offenders).toEqual([]);
    });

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

    it('registers the five BBB permissions with the plugin', () => {
        expect(bbbPermissions.map(p => p.Permission)).toEqual([
            readBbbServersPermission.Permission,
            manageBbbServersPermission.Permission,
            readBbbRoomsPermission.Permission,
            manageBbbRoomPermission.Permission,
            manageBbbAllowancePermission.Permission,
        ]);
        expect(manageBbbRoomPermission.Permission).toBe('ManageBbbRoom');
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
                return /ReadBbbServers|ManageBbbServers|ReadBbbRooms|ManageBbbRoom|ManageBbbAllowance/.test(code);
            });
        expect(mentions).toEqual([]);
    });

    it('guards every Admin API query, mutation and field of the plugin with a BBB permission', () => {
        for (const file of ['bbb-server-admin.resolver.ts', 'bbb-operations-admin.resolver.ts', 'bbb-room-access-admin.resolver.ts']) {
            const lines = readFileSync(join(PLUGIN_DIR, 'api', file), 'utf8').split('\n');
            let handlers = 0;
            lines.forEach((line, index) => {
                if (!/^\s*@(Query|Mutation|ResolveField)\(/.test(line)) return;
                handlers += 1;
                const nearby = lines.slice(Math.max(0, index - 3), index + 4).join('\n');
                expect(nearby, `${file}:${index + 1}`).toMatch(/@Allow\((read|manage)Bbb(Servers|Rooms|Room|Allowance)Permission\.Permission\)/);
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

    it('guards every Shop API handler as Public and gives it no way to start a meeting (DEC-084)', () => {
        const source = readFileSync(join(PLUGIN_DIR, 'api/bbb-room-access-shop.resolver.ts'), 'utf8');
        const handlers = source.match(/^\s*@(Query|Mutation)\(/gm) ?? [];
        expect(handlers.length).toBe(2);
        expect(source.match(/@Allow\(Permission\.Public\)/g)).toHaveLength(2);
        expect(source).not.toMatch(/startMeeting|reserve\(|joinModerator|createInvite/);
    });

    it('lets only the room-access service reserve a meeting, so the policy and the seller gate cannot be bypassed', () => {
        const callers = sourceFiles(PLUGIN_DIR)
            .filter(f => !f.includes('/test/'))
            .filter(f => /\.reserve\(/.test(readFileSync(f, 'utf8')))
            .map(f => f.slice(PLUGIN_DIR.length + 1));
        expect(callers).toEqual(['access/bbb-room-access.service.ts']);
    });

    it('reaches the seller plugin only through the contract port', () => {
        const source = readFileSync(join(PLUGIN_DIR, 'access/bbb-seller-gate.service.ts'), 'utf8');
        expect(source).toContain('SELLER_READINESS_PORT');
        expect(source).toContain('{ strict: false }');
        expect(source).not.toMatch(/seller-marketplace/);
    });

    it('never logs or stores a join URL', () => {
        const service = readFileSync(join(PLUGIN_DIR, 'access/bbb-room-access.service.ts'), 'utf8');
        expect(service).not.toMatch(/Logger\.[a-z]+\([^)]*url/i);
        const invite = readFileSync(join(PLUGIN_DIR, 'entities/bbb-room-invite.entity.ts'), 'utf8');
        expect(invite).not.toMatch(/\burl\b|token:/i);
    });

    it('shows Start, Join and Invite only to a seller with ManageBbbRoom, and keeps no join link in the page (DEC-084)', () => {
        const page = readFileSync(join(PLUGIN_DIR, 'dashboard/pages/free-rooms/BbbFreeRoomsPage.tsx'), 'utf8');
        expect(page).toMatch(/hasPermissions\(\['ManageBbbRoom'\]\) && platform === false/);
        const controls = readFileSync(join(PLUGIN_DIR, 'dashboard/pages/free-rooms/BbbRoomControls.tsx'), 'utf8');
        expect(controls).not.toMatch(/useState<string[^>]*>\([^)]*url/i);
        expect(controls).not.toMatch(/localStorage|sessionStorage|console\./);
    });
    it('completes a meeting only through the one completion function, called by the callback and the reconciliation (B4)', () => {
        const callers = sourceFiles(PLUGIN_DIR)
            .filter(f => !f.includes('/test/'))
            .filter(f => /completion\.complete\(/.test(readFileSync(f, 'utf8')))
            .map(f => f.slice(PLUGIN_DIR.length + 1))
            .sort();
        expect(callers).toEqual(['callback/bbb-callback.service.ts', 'completion/bbb-reconciliation.service.ts']);
        // Nothing else moves a meeting to COMPLETED.
        const movers = sourceFiles(PLUGIN_DIR)
            .filter(f => !f.includes('/test/'))
            .filter(f => /BbbMeetingState\.COMPLETED\s*,\s*\{|transitionMeeting\([^)]*COMPLETED/.test(readFileSync(f, 'utf8')))
            .map(f => f.slice(PLUGIN_DIR.length + 1));
        expect(movers).toEqual(['completion/bbb-meeting-completion.service.ts']);
    });

    it('serves the end callback on one public GET route whose path is the one BBB is given (B8)', () => {
        const controller = readFileSync(join(PLUGIN_DIR, 'callback/bbb-callback.controller.ts'), 'utf8');
        const constants = readFileSync(join(PLUGIN_DIR, 'constants.ts'), 'utf8');
        expect(controller.match(/@(Get|Post|Put|Patch|Delete)\(/g)).toEqual(['@Get(']);
        const path = /BBB_MEETING_ENDED_PATH = '([^']+)'/.exec(constants)?.[1];
        const route = `${/@Controller\('([^']+)'\)/.exec(controller)?.[1]}/${/@Get\('([^']+)'\)/.exec(controller)?.[1]}`;
        expect(path).toBe(route);
        // The token is checked before anything is saved.
        const service = readFileSync(join(PLUGIN_DIR, 'callback/bbb-callback.service.ts'), 'utf8');
        expect(service.indexOf('verifyBbbCallbackToken(')).toBeGreaterThan(-1);
        expect(service.indexOf('verifyBbbCallbackToken(')).toBeLessThan(service.indexOf('.insert()'));
    });
});
