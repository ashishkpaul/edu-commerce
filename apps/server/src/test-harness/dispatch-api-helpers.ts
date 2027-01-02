import type { SimpleGraphQLClient } from '@vendure/testing';
import gql from 'graphql-tag';

/**
 * Test-only. Grants the `ManageSellerDispatch` permission to the roles a seller Channel's owner holds, through the
 * Admin API as an operator would (it is deliberately not on the default seller role, plan section 7 item 2). Returns
 * the ids of the roles it changed.
 */
export async function grantSellerDispatchPermission(superAdmin: SimpleGraphQLClient, channelId: string): Promise<string[]> {
    const read = await superAdmin.query(gql`
        query {
            roles(options: { take: 100 }) { items { id code permissions channels { id } } }
        }
    `);
    type Role = { id: string; code: string; permissions: string[]; channels: Array<{ id: string }> };
    const roles = (read.roles.items as Role[]).filter(r => r.channels.some(c => c.id === channelId) && r.code !== '__super_admin_role__' && r.code !== '__customer_role__');
    const changed: string[] = [];
    for (const role of roles) {
        if (role.permissions.includes('ManageSellerDispatch')) continue;
        await superAdmin.query(
            gql`
                mutation ($input: UpdateRoleInput!) { updateRole(input: $input) { id permissions } }
            `,
            { input: { id: role.id, permissions: [...role.permissions, 'ManageSellerDispatch'] } },
        );
        changed.push(role.id);
    }
    if (roles.length === 0) throw new Error(`No seller role found for Channel ${channelId}`);
    return changed;
}

const SAVE_ZONE = gql`
    mutation ($input: SaveDispatchZoneInput!) { saveDispatchZone(input: $input) { id zoneCode enabled pincodeAllowlist } }
`;
const ENABLE_ZONE = gql`
    mutation ($channelId: ID!, $zoneCode: String!, $enabled: Boolean!, $reason: String!) {
        setDispatchZoneEnabled(channelId: $channelId, zoneCode: $zoneCode, enabled: $enabled, reason: $reason) { id zoneCode enabled }
    }
`;
const OPT_IN = gql`mutation { optInToDispatch { channelId status } }`;
const APPROVE = gql`
    mutation ($channelId: ID!, $reason: String!) { approveDispatchSeller(channelId: $channelId, reason: $reason) { channelId status } }
`;

/** Test-only. Enables a zone, opts a seller in and approves it, all through the production Admin API. */
export async function enableZoneAndEnrolViaApi(
    superAdmin: SimpleGraphQLClient,
    sellerAdmin: SimpleGraphQLClient,
    channelId: string,
    zoneCode: string,
    pincodes: string[],
): Promise<void> {
    await superAdmin.query(SAVE_ZONE, { input: { channelId, zoneCode, pincodeAllowlist: pincodes, reason: 'test setup' } });
    await superAdmin.query(ENABLE_ZONE, { channelId, zoneCode, enabled: true, reason: 'test setup' });
    await grantSellerDispatchPermission(superAdmin, channelId);
    await sellerAdmin.query(OPT_IN);
    await superAdmin.query(APPROVE, { channelId, reason: 'test setup' });
}
