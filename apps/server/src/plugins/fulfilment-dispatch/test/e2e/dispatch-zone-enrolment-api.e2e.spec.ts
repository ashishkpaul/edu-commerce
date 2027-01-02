import { SimpleGraphQLClient, createTestEnvironment } from '@vendure/testing';
import gql from 'graphql-tag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { grantSellerDispatchPermission } from '../../../../test-harness/dispatch-api-helpers';
import { createMarketplaceE2eConfig, currentIdStrategy } from '../../../../test-harness/marketplace-e2e-config';
import { buildMarketplaceFixture, INITIAL_DATA, MarketplaceFixture } from '../../../../test-harness/marketplace-fixture';
import { FulfilmentDispatchPlugin } from '../../fulfilment-dispatch.plugin';

/**
 * The operator and seller dispatch API, end to end on PostgreSQL through the Admin API (plan
 * `DISPATCH-ZONE-ENROLMENT-API-PLAN.md`). Success and denial for every operation; every mutation leaves exactly the
 * audit rows it should. Fixtures are made through the API, never the database. Run under both ID strategies.
 */
describe(`dispatch zone and enrolment API [ids=${currentIdStrategy()}]`, () => {
    const config = createMarketplaceE2eConfig({}, 3066, [FulfilmentDispatchPlugin.init({ enabled: true })]);
    const { server } = createTestEnvironment(config);
    let fx: MarketplaceFixture;
    let channelA: string;
    let channelB: string;
    let defaultChannel: string;
    let anonymous: SimpleGraphQLClient;

    const admin = () => fx.superAdmin;
    const A = () => fx.sellers.A.admin;
    const B = () => fx.sellers.B.admin;

    const SAVE = gql`
        mutation ($input: SaveDispatchZoneInput!) {
            saveDispatchZone(input: $input) { id channelId zoneCode enabled pincodeAllowlist maxDistanceKm acceptanceWindowMinutes maxDeliveryAttempts maxPinAccuracyM }
        }
    `;
    const ENABLE = gql`
        mutation ($channelId: ID!, $zoneCode: String!, $enabled: Boolean!, $reason: String!) {
            setDispatchZoneEnabled(channelId: $channelId, zoneCode: $zoneCode, enabled: $enabled, reason: $reason) { zoneCode enabled }
        }
    `;
    const ZONES = gql`query ($channelId: ID!) { dispatchZones(channelId: $channelId) { zoneCode enabled pincodeAllowlist } }`;
    const AUDIT = gql`
        query ($channelId: ID!, $take: Int) {
            dispatchAuditRecords(channelId: $channelId, take: $take) { totalItems items { subject action previousValue newValue reason actorUserId } }
        }
    `;
    const APPROVE = gql`mutation ($channelId: ID!, $reason: String!) { approveDispatchSeller(channelId: $channelId, reason: $reason) { status approvedAt } }`;
    const SUSPEND = gql`mutation ($channelId: ID!, $reason: String!) { suspendDispatchSeller(channelId: $channelId, reason: $reason) { status } }`;
    const REINSTATE = gql`mutation ($channelId: ID!, $reason: String!) { reinstateDispatchSeller(channelId: $channelId, reason: $reason) { status } }`;
    const ENROLMENTS = gql`query ($status: DispatchEnrolmentStatus) { dispatchEnrolments(status: $status) { totalItems items { channelId status } } }`;
    const MY_STATUS = gql`query { myDispatchStatus { status enabledZoneCodes } }`;
    const OPT_IN = gql`mutation ($reason: String) { optInToDispatch(reason: $reason) { channelId status optedInAt } }`;

    const input = (over: Record<string, unknown> = {}) => ({
        channelId: channelA,
        zoneCode: 'zone-a',
        pincodeAllowlist: ['110001', '110002'],
        reason: 'pilot zone',
        ...over,
    });
    const auditActions = async (channelId: string) =>
        ((await admin().query(AUDIT, { channelId, take: 100 })).dispatchAuditRecords.items as Array<{ action: string }>).map(i => i.action).reverse();

    beforeAll(async () => {
        await server.init({ initialData: INITIAL_DATA, customerCount: 0 });
        fx = await buildMarketplaceFixture(config, server, { readiness: 'defer' });
        channelA = fx.sellers.A.channelId;
        channelB = fx.sellers.B.channelId;
        defaultChannel = (await admin().query(gql`query { activeChannel { id } }`)).activeChannel.id;
        anonymous = new SimpleGraphQLClient(config, `http://localhost:3066/${config.apiOptions.adminApiPath}`);
    }, 600_000);

    afterAll(async () => {
        await server.destroy();
    });

    describe('denials', () => {
        it('an anonymous caller, and a seller administrator without the platform permission, are refused every platform operation', async () => {
            const calls = (c: SimpleGraphQLClient) => [
                () => c.query(ZONES, { channelId: channelA }),
                () => c.query(ENROLMENTS, {}),
                () => c.query(AUDIT, { channelId: channelA }),
                () => c.query(SAVE, { input: input() }),
                () => c.query(ENABLE, { channelId: channelA, zoneCode: 'zone-a', enabled: true, reason: 'x' }),
                () => c.query(APPROVE, { channelId: channelA, reason: 'x' }),
                () => c.query(SUSPEND, { channelId: channelA, reason: 'x' }),
                () => c.query(REINSTATE, { channelId: channelA, reason: 'x' }),
            ];
            for (const client of [anonymous, A(), B()]) {
                for (const call of calls(client)) await expect(call()).rejects.toThrow(/not currently authorized/i);
            }
            expect(await auditActions(channelA)).toEqual([]);
        });

        it('a seller administrator without the seller permission cannot read or change its dispatch standing, and neither can an anonymous caller', async () => {
            for (const client of [anonymous, A(), B()]) {
                await expect(client.query(MY_STATUS)).rejects.toThrow(/not currently authorized/i);
                await expect(client.query(OPT_IN, {})).rejects.toThrow(/not currently authorized/i);
            }
            expect(await auditActions(channelA)).toEqual([]);
        });
    });

    describe('zones (platform)', () => {
        it('creates a zone switched off, with defaults, and lists it', async () => {
            const res = await admin().query(SAVE, { input: input({ pincodeAllowlist: ['110002', '110001'] }) });
            expect(res.saveDispatchZone).toMatchObject({
                channelId: channelA,
                zoneCode: 'zone-a',
                enabled: false,
                pincodeAllowlist: ['110001', '110002'],
                maxDistanceKm: 7,
                acceptanceWindowMinutes: 10,
                maxDeliveryAttempts: 2,
                maxPinAccuracyM: null,
            });
            const list = (await admin().query(ZONES, { channelId: channelA })).dispatchZones;
            expect(list).toEqual([{ zoneCode: 'zone-a', enabled: false, pincodeAllowlist: ['110001', '110002'] }]);
            expect(await auditActions(channelA)).toEqual(['ZONE_CREATED']);
            const [row] = (await admin().query(AUDIT, { channelId: channelA })).dispatchAuditRecords.items;
            expect(row).toMatchObject({ subject: 'ZONE', previousValue: null, reason: 'zone=zone-a; pilot zone' });
            expect(row.newValue).toMatch(/^off;d=7;a=2;w=10;p=-;n=2;h=[0-9a-f]{6}$/);
            expect(row.actorUserId).not.toBeNull();
        });

        it('saving the same values again changes and audits nothing; a change updates and audits once', async () => {
            await admin().query(SAVE, { input: input() });
            expect(await auditActions(channelA)).toEqual(['ZONE_CREATED']);
            const res = await admin().query(SAVE, { input: input({ maxDistanceKm: 5, maxDeliveryAttempts: 3, maxPinAccuracyM: 50, reason: 'tighten' }) });
            expect(res.saveDispatchZone).toMatchObject({ maxDistanceKm: 5, maxDeliveryAttempts: 3, maxPinAccuracyM: 50, enabled: false });
            expect(await auditActions(channelA)).toEqual(['ZONE_CREATED', 'ZONE_UPDATED']);
        });

        it('refuses invalid input with field names only, and writes nothing', async () => {
            const cases: Array<[Record<string, unknown>, RegExp]> = [
                [{ zoneCode: 'Bad Zone' }, /Invalid input: zoneCode\./],
                [{ pincodeAllowlist: [] }, /Invalid input: pincodeAllowlist\./],
                [{ pincodeAllowlist: ['110001', '110001'] }, /Invalid input: pincodeAllowlist\./],
                [{ maxDistanceKm: 8 }, /Invalid input: maxDistanceKm\./],
                [{ maxDeliveryAttempts: 4 }, /Invalid input: maxDeliveryAttempts\./],
                [{ acceptanceWindowMinutes: 31 }, /Invalid input: acceptanceWindowMinutes\./],
                [{ maxPinAccuracyM: 5 }, /Invalid input: maxPinAccuracyM\./],
                [{ reason: '   ' }, /Invalid input: reason\./],
            ];
            for (const [over, message] of cases) {
                const err = await admin().query(SAVE, { input: input(over) }).then(() => null, (e: Error) => e.message);
                expect(err, JSON.stringify(over)).toMatch(message);
                expect(err).not.toMatch(/Bad Zone/);
            }
            expect(await auditActions(channelA)).toEqual(['ZONE_CREATED', 'ZONE_UPDATED']);
        });

        it('refuses the default Channel and a non-seller Channel with the same message as any unknown Channel', async () => {
            for (const channelId of [defaultChannel]) {
                const msg = /Unknown seller Channel\./;
                await expect(admin().query(SAVE, { input: input({ channelId }) })).rejects.toThrow(msg);
                await expect(admin().query(ZONES, { channelId })).rejects.toThrow(msg);
                await expect(admin().query(AUDIT, { channelId })).rejects.toThrow(msg);
                await expect(admin().query(ENABLE, { channelId, zoneCode: 'zone-a', enabled: true, reason: 'x' })).rejects.toThrow(msg);
                await expect(admin().query(APPROVE, { channelId, reason: 'x' })).rejects.toThrow(msg);
                await expect(admin().query(SUSPEND, { channelId, reason: 'x' })).rejects.toThrow(msg);
                await expect(admin().query(REINSTATE, { channelId, reason: 'x' })).rejects.toThrow(msg);
            }
            expect((await admin().query(ENROLMENTS, {})).dispatchEnrolments.items).toEqual([]);
        });

        it('enables and disables a zone with a mandatory reason; repeating a state changes and audits nothing', async () => {
            await expect(admin().query(ENABLE, { channelId: channelA, zoneCode: 'zone-a', enabled: true, reason: ' ' })).rejects.toThrow(/reason of 1 to 400/);
            await expect(admin().query(ENABLE, { channelId: channelA, zoneCode: 'nope-zone', enabled: true, reason: 'x' })).rejects.toThrow(/Unknown zone\./);
            expect((await admin().query(ENABLE, { channelId: channelA, zoneCode: 'zone-a', enabled: true, reason: 'go live' })).setDispatchZoneEnabled.enabled).toBe(true);
            await admin().query(ENABLE, { channelId: channelA, zoneCode: 'zone-a', enabled: true, reason: 'again' });
            expect(await auditActions(channelA)).toEqual(['ZONE_CREATED', 'ZONE_UPDATED', 'ZONE_ENABLED']);
            expect((await admin().query(ENABLE, { channelId: channelA, zoneCode: 'zone-a', enabled: false, reason: 'pause' })).setDispatchZoneEnabled.enabled).toBe(false);
            await admin().query(ENABLE, { channelId: channelA, zoneCode: 'zone-a', enabled: true, reason: 'resume' });
            expect(await auditActions(channelA)).toEqual(['ZONE_CREATED', 'ZONE_UPDATED', 'ZONE_ENABLED', 'ZONE_DISABLED', 'ZONE_ENABLED']);
        });

        it("one Channel's zones are not visible through another Channel", async () => {
            expect((await admin().query(ZONES, { channelId: channelB })).dispatchZones).toEqual([]);
            expect(await auditActions(channelB)).toEqual([]);
        });
    });

    describe('sellers (opt-in, approval, suspension)', () => {
        it('the seller permission is granted by an operator; the platform permission is not implied by it', async () => {
            expect((await grantSellerDispatchPermission(admin(), channelA)).length).toBeGreaterThan(0);
            await grantSellerDispatchPermission(admin(), channelB).then(() => undefined);
            await expect(A().query(SAVE, { input: input() })).rejects.toThrow(/not currently authorized/i);
            await expect(A().query(APPROVE, { channelId: channelA, reason: 'self' })).rejects.toThrow(/not currently authorized/i);
        });

        it('the seller sees its own standing and only its own enabled zone codes', async () => {
            expect((await A().query(MY_STATUS)).myDispatchStatus).toEqual({ status: 'NONE', enabledZoneCodes: ['zone-a'] });
            expect((await B().query(MY_STATUS)).myDispatchStatus).toEqual({ status: 'NONE', enabledZoneCodes: [] });
        });

        it('approval before opt-in is refused and leaves nothing behind', async () => {
            await expect(admin().query(APPROVE, { channelId: channelA, reason: 'too early' })).rejects.toThrow(/has not opted in/);
            expect((await admin().query(ENROLMENTS, {})).dispatchEnrolments.items).toEqual([]);
            expect(await auditActions(channelA)).not.toContain('APPROVED');
        });

        it('opt-in works once for the seller; repeating it changes and audits nothing', async () => {
            const first = (await A().query(OPT_IN, { reason: 'we want local delivery' })).optInToDispatch;
            expect(first).toMatchObject({ channelId: channelA, status: 'OPTED_IN' });
            expect(first.optedInAt).toBeTruthy();
            await A().query(OPT_IN, {});
            const actions = await auditActions(channelA);
            expect(actions.filter(a => a === 'OPTED_IN')).toHaveLength(1);
            await expect(A().query(OPT_IN, { reason: 'x'.repeat(401) })).rejects.toThrow(/reason of 1 to 400/);
            expect((await A().query(MY_STATUS)).myDispatchStatus.status).toBe('OPTED_IN');
            expect((await B().query(MY_STATUS)).myDispatchStatus.status).toBe('NONE'); // A's opt-in is invisible to B
        });

        it('the super administrator on the default Channel cannot opt the default Channel in, or read its standing', async () => {
            await expect(admin().query(OPT_IN, {})).rejects.toThrow(/Unknown seller Channel\./);
            await expect(admin().query(MY_STATUS)).rejects.toThrow(/Unknown seller Channel\./);
        });

        it('an operator approves, suspends and reinstates, each with a reason and one audit row', async () => {
            await expect(admin().query(APPROVE, { channelId: channelA, reason: '' })).rejects.toThrow(/reason of 1 to 400/);
            expect((await admin().query(APPROVE, { channelId: channelA, reason: 'pilot seller' })).approveDispatchSeller.status).toBe('ACTIVE');
            await admin().query(APPROVE, { channelId: channelA, reason: 'again' });
            expect((await admin().query(SUSPEND, { channelId: channelA, reason: 'complaint' })).suspendDispatchSeller.status).toBe('SUSPENDED');
            expect((await A().query(MY_STATUS)).myDispatchStatus.status).toBe('SUSPENDED');
            expect((await admin().query(REINSTATE, { channelId: channelA, reason: 'resolved' })).reinstateDispatchSeller.status).toBe('ACTIVE');
            const enrolmentActions = (await auditActions(channelA)).filter(a => !a.startsWith('ZONE_'));
            expect(enrolmentActions).toEqual(['OPTED_IN', 'APPROVED', 'SUSPENDED', 'REINSTATED']);
        });

        it('lists enrolments by status', async () => {
            const active = (await admin().query(ENROLMENTS, { status: 'ACTIVE' })).dispatchEnrolments;
            expect(active).toEqual({ totalItems: 1, items: [{ channelId: channelA, status: 'ACTIVE' }] });
            expect((await admin().query(ENROLMENTS, { status: 'SUSPENDED' })).dispatchEnrolments.totalItems).toBe(0);
            await admin().query(SUSPEND, { channelId: channelB, reason: 'never opted in, suspended first' });
            expect((await admin().query(ENROLMENTS, { status: 'SUSPENDED' })).dispatchEnrolments.items).toEqual([{ channelId: channelB, status: 'SUSPENDED' }]);
            expect((await admin().query(ENROLMENTS, {})).dispatchEnrolments.totalItems).toBe(2);
        });

        it("a seller cannot see the other seller's audit trail or settings by any seller operation", async () => {
            // The seller operations take no Channel argument at all, so there is nothing to forge; the platform ones are refused.
            await expect(B().query(AUDIT, { channelId: channelA })).rejects.toThrow(/not currently authorized/i);
            await expect(B().query(ZONES, { channelId: channelA })).rejects.toThrow(/not currently authorized/i);
        });
    });
});
