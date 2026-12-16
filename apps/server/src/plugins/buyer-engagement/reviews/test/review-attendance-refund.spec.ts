import { OrderLine, Payment, Refund } from '@vendure/core';
import { describe, expect, it, vi } from 'vitest';

import { ServiceSessionAttendanceContractPayload, ServiceSessionAttendedEvent } from '../../../../contracts';
import { LineRefundChecker } from '../eligibility/line-refund.checker';
import { ReviewAttendanceEvidence } from '../entities/review-attendance-evidence.entity';
import { ReviewAttendanceService } from '../services/review-attendance.service';
import { ServiceSessionAttendanceSubscriber } from '../subscribers/service-session-attendance.subscriber';
import { ctx, fakeConnection, fakeQb } from './fakes';

// ---- LineRefundChecker -------------------------------------------------------------------------------------

type PaymentRow = { id: number; amount: number };
type RefundRow = { paymentId: number; total: number; lines: { orderLineId: number; quantity: number }[] };

function checker(opts: { payments?: PaymentRow[]; refunds?: RefundRow[]; counterparts?: { id: number; quantity: number }[] }) {
    const refundFind = vi.fn(async () => opts.refunds ?? []);
    const repos = new Map<unknown, unknown>([
        [Payment, { find: vi.fn(async () => opts.payments ?? []) }],
        [Refund, { find: refundFind }],
        [OrderLine, { find: vi.fn(async () => opts.counterparts ?? []) }],
    ]);
    return { checker: new LineRefundChecker(fakeConnection(repos)), refundFind };
}
const line = (over: Record<string, unknown> = {}) =>
    ({ id: 40, quantity: 2, productVariantId: 9, order: { id: 10, aggregateOrderId: null }, ...over }) as any;

describe('LineRefundChecker', () => {
    it('no settled payment -> nothing to refund', async () => {
        expect(await checker({ payments: [] }).checker.isFullyRefunded(ctx(), line())).toBe(false);
    });
    it('no refunds -> not refunded', async () => {
        expect(await checker({ payments: [{ id: 1, amount: 1000 }], refunds: [] }).checker.isFullyRefunded(ctx(), line())).toBe(false);
    });
    it('refunds that add up to the whole payment -> refunded, whatever lines they name', async () => {
        const refunds = [{ paymentId: 1, total: 600, lines: [] }, { paymentId: 1, total: 400, lines: [] }];
        expect(await checker({ payments: [{ id: 1, amount: 1000 }], refunds }).checker.isFullyRefunded(ctx(), line())).toBe(true);
    });
    it('refund lines that cover the quantity of this line -> refunded, even if other lines were not', async () => {
        const refunds = [{ paymentId: 1, total: 500, lines: [{ orderLineId: 40, quantity: 2 }] }];
        expect(await checker({ payments: [{ id: 1, amount: 1000 }], refunds }).checker.isFullyRefunded(ctx(), line())).toBe(true);
    });
    it('refund lines of several refunds add up', async () => {
        const refunds = [
            { paymentId: 1, total: 250, lines: [{ orderLineId: 40, quantity: 1 }] },
            { paymentId: 1, total: 250, lines: [{ orderLineId: 40, quantity: 1 }] },
        ];
        expect(await checker({ payments: [{ id: 1, amount: 1000 }], refunds }).checker.isFullyRefunded(ctx(), line())).toBe(true);
    });
    it('a partly refunded line is still reviewable', async () => {
        const refunds = [{ paymentId: 1, total: 250, lines: [{ orderLineId: 40, quantity: 1 }] }];
        expect(await checker({ payments: [{ id: 1, amount: 1000 }], refunds }).checker.isFullyRefunded(ctx(), line())).toBe(false);
    });
    it('a refund of another line of the same order does not count against this one', async () => {
        const refunds = [{ paymentId: 1, total: 500, lines: [{ orderLineId: 41, quantity: 2 }] }];
        expect(await checker({ payments: [{ id: 1, amount: 1000 }], refunds }).checker.isFullyRefunded(ctx(), line())).toBe(false);
    });
    it('only Pending and Settled refunds are asked for, so a Failed refund never counts', async () => {
        const { checker: c, refundFind } = checker({ payments: [{ id: 1, amount: 1000 }], refunds: [] });
        await c.isFullyRefunded(ctx(), line());
        const where = (refundFind.mock.calls[0] as any[])[0].where;
        expect(JSON.stringify(where.state)).toMatch(/Pending/);
        expect(JSON.stringify(where.state)).toMatch(/Settled/);
        expect(JSON.stringify(where.state)).not.toMatch(/Failed/);
    });
    it('a seller line of a split order is refunded when its unambiguous aggregate counterpart is', async () => {
        const refunds = [{ paymentId: 1, total: 500, lines: [{ orderLineId: 90, quantity: 2 }] }];
        const result = await checker({
            payments: [{ id: 1, amount: 1000 }],
            refunds,
            counterparts: [{ id: 90, quantity: 2 }],
        }).checker.isFullyRefunded(ctx(), line({ order: { id: 10, aggregateOrderId: 11 } }));
        expect(result).toBe(true);
    });
    it('two aggregate lines of one variant are ambiguous, so the counterpart rule does not fire', async () => {
        const refunds = [{ paymentId: 1, total: 500, lines: [{ orderLineId: 90, quantity: 2 }] }];
        const result = await checker({
            payments: [{ id: 1, amount: 1000 }],
            refunds,
            counterparts: [{ id: 90, quantity: 2 }, { id: 91, quantity: 2 }],
        }).checker.isFullyRefunded(ctx(), line({ order: { id: 10, aggregateOrderId: 11 } }));
        expect(result).toBe(false);
    });
});

// ---- ReviewAttendanceService + subscriber ------------------------------------------------------------------

const payload = (over: Partial<ServiceSessionAttendanceContractPayload> = {}): ServiceSessionAttendanceContractPayload =>
    ({
        version: 1,
        occurredAt: '2026-12-16T05:00:00.000Z',
        attendanceId: 'att-1',
        customerId: 5,
        orderLineId: 40,
        productId: 7,
        channelId: 2,
        sessionRef: 'meeting-1',
        attendedSeconds: 1200,
        ...over,
    }) as ServiceSessionAttendanceContractPayload;

function attendanceService(identifiers: unknown[] = [{ id: 1 }]) {
    const insert = fakeQb({ execute: { identifiers } });
    const sumQb = fakeQb({ getRawOne: { seconds: '1500' } });
    const deleteFn = vi.fn(async () => ({}));
    const rawRepo = { createQueryBuilder: () => insert, delete: deleteFn };
    const connection = {
        ...fakeConnection(new Map<unknown, unknown>([[ReviewAttendanceEvidence, { createQueryBuilder: () => sumQb }]])),
        rawConnection: { getRepository: () => rawRepo },
    };
    return { service: new ReviewAttendanceService(connection as any), insert, sumQb, deleteFn };
}

describe('ReviewAttendanceService.record', () => {
    it('stores a well-formed record, ids and a duration only', async () => {
        const { service, insert } = attendanceService();
        expect(await service.record(payload())).toBe(true);
        const values = insert.calls.values[0][0] as Record<string, unknown>;
        expect(values).toMatchObject({ attendanceId: 'att-1', customerId: 5, orderLineId: 40, attendedSeconds: 1200 });
        expect(Object.keys(values).sort()).toEqual(
            ['attendanceId', 'attendedSeconds', 'channelId', 'customerId', 'occurredAt', 'orderLineId', 'productId', 'sessionRef'],
        );
    });
    it('is idempotent: the insert ignores a repeated attendance id', async () => {
        const { service, insert } = attendanceService([{}]);
        expect(await service.record(payload())).toBe(false);
        expect(insert.calls.orIgnore).toHaveLength(1);
    });
    it.each([
        ['an unknown version', { version: 2 as never }],
        ['no attendance id', { attendanceId: '' }],
        ['an over-long attendance id', { attendanceId: 'x'.repeat(101) }],
        ['no session reference', { sessionRef: '' }],
        ['no customer', { customerId: null as never }],
        ['no order line', { orderLineId: undefined as never }],
        ['zero seconds', { attendedSeconds: 0 }],
        ['negative seconds', { attendedSeconds: -5 }],
        ['non-numeric seconds', { attendedSeconds: Number.NaN }],
        ['an invalid date', { occurredAt: 'not a date' }],
    ])('refuses %s and stores nothing', async (_name, over) => {
        const { service, insert } = attendanceService();
        expect(await service.record(payload(over as never))).toBe(false);
        expect(insert.calls.values).toBeUndefined();
    });
    it('rounds fractional seconds down', async () => {
        const { service, insert } = attendanceService();
        await service.record(payload({ attendedSeconds: 600.9 }));
        expect((insert.calls.values[0][0] as { attendedSeconds: number }).attendedSeconds).toBe(600);
    });
});

describe('ReviewAttendanceService reads and deletes', () => {
    it('sums the seconds of this Customer on this line', async () => {
        const { service, sumQb } = attendanceService();
        expect(await service.attendedSeconds(ctx(), 5, 40)).toBe(1500);
        expect(JSON.stringify(sumQb.calls.where)).toMatch(/orderLineId/);
        expect(JSON.stringify(sumQb.calls.andWhere)).toMatch(/customerId/);
    });
    it('deletes a Customer\'s rows', async () => {
        const { service, deleteFn } = attendanceService();
        await service.deleteForCustomer(5);
        expect(deleteFn).toHaveBeenCalledWith({ customerId: 5 });
    });
});

describe('ServiceSessionAttendanceSubscriber', () => {
    it('records the payload of the event', async () => {
        const record = vi.fn(async () => true);
        const subscriber = new ServiceSessionAttendanceSubscriber({} as any, { record } as any);
        await subscriber.handle(new ServiceSessionAttendedEvent(ctx(), payload()));
        expect(record).toHaveBeenCalledWith(payload());
    });
    it('swallows a failure, so the publisher is never blocked', async () => {
        const record = vi.fn(async () => {
            throw new Error('db down');
        });
        const subscriber = new ServiceSessionAttendanceSubscriber({} as any, { record } as any);
        await expect(subscriber.handle(new ServiceSessionAttendedEvent(ctx(), payload()))).resolves.toBeUndefined();
    });
});
