import { describe, expect, it } from 'vitest';

import {
    BBB_PERMISSION_NAMES,
    BBB_PORTAL_ONLY_PERMISSION_NAMES,
    BBB_SELLER_PERMISSION_NAMES,
} from '../../../../contracts';
import {
    PORTAL_ONLY_PERMISSIONS,
    SELLER_OWNER_BASE_PERMISSIONS,
    SellerProvisioningService,
} from '../../onboarding/seller-provisioning.service';

/** DEC-080: a seller reads its own BBB room and nothing else; the rest of BBB is platform operations. */
describe('seller owner Role and BigBlueButton permissions', () => {
    it('grants the seller owner Role only ReadBbbRooms and ManageBbbRoom', () => {
        expect(BBB_SELLER_PERMISSION_NAMES).toEqual([BBB_PERMISSION_NAMES.readRooms, BBB_PERMISSION_NAMES.manageRoom]);
        expect(SELLER_OWNER_BASE_PERMISSIONS).toContain('ReadBbbRooms');
        expect(SELLER_OWNER_BASE_PERMISSIONS).toContain('ManageBbbRoom');
        for (const name of BBB_PORTAL_ONLY_PERMISSION_NAMES) {
            expect(SELLER_OWNER_BASE_PERMISSIONS, name).not.toContain(name);
        }
    });

    it('strips the portal BBB permissions from any seller Role, and keeps ReadBbbRooms', () => {
        expect([...BBB_PORTAL_ONLY_PERMISSION_NAMES].sort()).toEqual(['ManageBbbAllowance', 'ManageBbbServers', 'ReadBbbServers']);
        for (const name of BBB_PORTAL_ONLY_PERMISSION_NAMES) {
            expect(PORTAL_ONLY_PERMISSIONS.has(name), name).toBe(true);
        }
        expect(PORTAL_ONLY_PERMISSIONS.has('ReadBbbRooms')).toBe(false);
        expect(PORTAL_ONLY_PERMISSIONS.has('ManageBbbRoom')).toBe(false);
    });

    // Regression: RoleService.getAllPermissions() lists ONLY core permissions, so resolving against it silently
    // dropped every custom permission (ReadBbbRooms, review, enquiry, ...) when reconciling seller owner Roles.
    it('resolves custom permissions from authOptions.customPermissions, not only the core list', () => {
        const core = ['Authenticated', 'ReadCatalog'];
        const custom = [...BBB_PORTAL_ONLY_PERMISSION_NAMES, 'ReadBbbRooms'];
        const service = Object.create(SellerProvisioningService.prototype) as {
            roleService: unknown;
            configService: unknown;
            resolveSellerOwnerPermissions(): string[];
        };
        service.roleService = { getAllPermissions: () => core };
        service.configService = { authOptions: { customPermissions: custom.map(name => ({ getMetadata: () => [{ name }] })) } };
        const granted = service.resolveSellerOwnerPermissions();
        expect(granted).toContain('ReadBbbRooms');
        expect(granted).toContain('ReadCatalog');
        for (const name of BBB_PORTAL_ONLY_PERMISSION_NAMES) {
            expect(granted, name).not.toContain(name);
        }
    });
});
