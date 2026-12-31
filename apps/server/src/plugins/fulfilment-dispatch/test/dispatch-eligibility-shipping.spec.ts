import { describe, expect, it, vi } from 'vitest';

import { DispatchEligibilityService } from '../dispatch-eligibility.service';

/**
 * The ShippingMethod mapping read (ADR-017 section 8 item 1), against a faked connection: what counts as "mapped",
 * and that the read happens before any zone, enrolment or pickup read and fails closed.
 */
const ctx = { channel: { code: 'seller-a', sellerId: 7 }, channelId: 5 } as never;
const order = { id: 11, shippingAddress: {} } as never;

function service(shippingLines: unknown[], methods: unknown[]) {
    const zoneFind = vi.fn(async () => []);
    const connection = {
        getRepository: (_ctx: unknown, entity: { name: string }) => {
            if (entity.name === 'ShippingLine') return { find: vi.fn(async () => shippingLines) };
            if (entity.name === 'ShippingMethod') return { find: vi.fn(async () => methods) };
            if (entity.name === 'DispatchZoneConfig') return { find: zoneFind };
            return { find: vi.fn(async () => []), findOne: vi.fn(async () => null) };
        },
    };
    const moduleRef = { get: () => { throw new Error('no reader'); } };
    const svc = new DispatchEligibilityService(connection as never, moduleRef as never, { enabled: true } as never);
    return { svc, zoneFind };
}

const line = (shippingMethodId: number | null) => ({ id: 1, shippingMethodId });
const method = (id: number, code: string) => ({ id, fulfillmentHandlerCode: code });
const reasonOf = async (svc: DispatchEligibilityService) => {
    const r = await svc.evaluate(ctx, [order], 1);
    return r.ok ? 'OK' : r.reason;
};

describe('DispatchEligibilityService: shipping method mapping', () => {
    it('refuses an order with no shipping line, and reads nothing else', async () => {
        const { svc, zoneFind } = service([], []);
        expect(await reasonOf(svc)).toBe('SHIPPING_METHOD_NOT_MAPPED');
        expect(zoneFind).not.toHaveBeenCalled();
    });
    it('refuses a shipping line with no method', async () => {
        const { svc } = service([line(null)], []);
        expect(await reasonOf(svc)).toBe('SHIPPING_METHOD_NOT_MAPPED');
    });
    it('refuses when one line is on local-hub and another has no method', async () => {
        const { svc } = service([line(3), line(null)], [method(3, 'local-hub')]);
        expect(await reasonOf(svc)).toBe('SHIPPING_METHOD_NOT_MAPPED');
    });
    it('refuses a line whose method cannot be found', async () => {
        const { svc } = service([line(3)], []);
        expect(await reasonOf(svc)).toBe('SHIPPING_METHOD_NOT_MAPPED');
    });
    it('refuses a line on another handler', async () => {
        const { svc } = service([line(3)], [method(3, 'manual-fulfillment')]);
        expect(await reasonOf(svc)).toBe('SHIPPING_METHOD_NOT_MAPPED');
    });
    it('refuses when only some shipping lines are on local-hub', async () => {
        const { svc } = service([line(3), line(4)], [method(3, 'local-hub'), method(4, 'manual-fulfillment')]);
        expect(await reasonOf(svc)).toBe('SHIPPING_METHOD_NOT_MAPPED');
    });
    it('passes this check when every shipping line is on local-hub (the next check, the zone, then decides)', async () => {
        const { svc, zoneFind } = service([line(3), line(4)], [method(3, 'local-hub'), method(4, 'local-hub')]);
        expect(await reasonOf(svc)).toBe('NO_ENABLED_ZONE');
        expect(zoneFind).toHaveBeenCalledTimes(1);
    });
    it('two lines on the same local-hub method pass too', async () => {
        const { svc } = service([line(3), line(3)], [method(3, 'local-hub')]);
        expect(await reasonOf(svc)).toBe('NO_ENABLED_ZONE');
    });
});
