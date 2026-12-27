import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import {
    EventBus,
    OrderEvent,
    OrderPlacedEvent,
    OrderStateTransitionEvent,
    PaymentStateTransitionEvent,
    PluginCommonModule,
    StockMovementEvent,
    StockShortfallEvent,
    TransactionalConnection,
    VendureEvent,
    VendurePlugin,
} from '@vendure/core';
import { TRANSACTION_MANAGER_KEY } from '@vendure/core/dist/common/constants';
import { EntitySubscriberInterface, InsertEvent, UpdateEvent } from 'typeorm';

export interface RecordedEvent {
    seq: number;
    ms: number;
    source: 'published' | 'delivered-after-commit' | 'db-insert' | 'db-update';
    name: string;
    /** Identifier of the database transaction (query runner) the call ran in; null = none. */
    tx: number | null;
    detail: Record<string, unknown>;
}

/** Process-wide log; one test file runs one server, so a module-level buffer is enough. */
export const recordedEvents: RecordedEvent[] = [];
let seq = 0;
let t0 = Date.now();
const txIds = new WeakMap<object, number>();
let nextTx = 1;

export function clearRecordedEvents() {
    recordedEvents.length = 0;
    seq = 0;
    t0 = Date.now();
}

function txOf(queryRunner: unknown): number | null {
    if (!queryRunner || typeof queryRunner !== 'object') return null;
    if (!(queryRunner as { isTransactionActive?: boolean }).isTransactionActive) return null;
    let id = txIds.get(queryRunner);
    if (id === undefined) {
        id = nextTx++;
        txIds.set(queryRunner, id);
    }
    return id;
}

function push(source: RecordedEvent['source'], name: string, tx: number | null, detail: Record<string, unknown>) {
    recordedEvents.push({ seq: ++seq, ms: Date.now() - t0, source, name, tx, detail });
}

const WATCHED_ENTITIES = new Set(['Order', 'Payment', 'Allocation', 'Sale', 'Cancellation', 'Release', 'Fulfillment']);

/** Read-only TypeORM subscriber: records inserts and updates of watched entities with their transaction. */
export class DbWriteRecorder implements EntitySubscriberInterface {
    afterInsert(event: InsertEvent<any>) {
        const name = event.entity?.constructor?.name;
        if (!name || !WATCHED_ENTITIES.has(name)) return;
        push('db-insert', name, txOf(event.queryRunner), {
            id: String(event.entity.id),
            ...(name === 'Order' ? { type: event.entity.type, state: event.entity.state } : {}),
            ...(name === 'Payment' ? { state: event.entity.state, amount: event.entity.amount } : {}),
            ...(['Allocation', 'Sale', 'Cancellation', 'Release'].includes(name) ? { quantity: event.entity.quantity } : {}),
        });
    }
    afterUpdate(event: UpdateEvent<any>) {
        const name = event.entity?.constructor?.name;
        if (!name || !WATCHED_ENTITIES.has(name)) return;
        push('db-update', name, txOf(event.queryRunner), {
            id: String((event.entity as any).id),
            ...(name === 'Order' ? { type: (event.entity as any).type, state: (event.entity as any).state } : {}),
            ...(name === 'Payment' ? { state: (event.entity as any).state } : {}),
        });
    }
}

const WATCHED_EVENTS: Array<new (...args: any[]) => VendureEvent> = [
    OrderPlacedEvent,
    OrderStateTransitionEvent,
    OrderEvent,
    PaymentStateTransitionEvent,
    StockMovementEvent,
    StockShortfallEvent,
];

function describeEvent(e: any): Record<string, unknown> {
    switch (e.constructor) {
        case OrderPlacedEvent:
        case OrderStateTransitionEvent:
            return { orderId: String(e.order.id), type: e.order.type, from: e.fromState, to: e.toState };
        case OrderEvent:
            return { orderId: String(e.order.id), type: e.order.type, eventType: e.type };
        case PaymentStateTransitionEvent:
            return { paymentId: String(e.payment.id), from: e.fromState, to: e.toState };
        case StockMovementEvent:
            return { type: e.type, movements: e.stockMovements.map((m: any) => `${m.type}:${m.quantity}`) };
        case StockShortfallEvent:
            return { orderId: String(e.order.id), shortfalls: e.shortfalls.map((x: any) => `${x.productVariantId}:${x.requested}->${x.allocated}`) };
        default:
            return {};
    }
}

/**
 * Test-only and read-only (B2.8.0). It records, per call: events at the moment they are published (with the
 * transaction the publishing context carries), the same events as subscribers receive them after commit, and
 * inserts/updates of watched entities with the transaction they ran in. It never writes and never throws.
 */
@Injectable()
class EventRecorder implements OnApplicationBootstrap {
    constructor(
        private readonly eventBus: EventBus,
        private readonly connection: TransactionalConnection,
    ) {}

    onApplicationBootstrap() {
        // Same registration route Vendure uses for its own TypeORM subscribers.
        (this.connection.rawConnection.subscribers as unknown[]).push(new DbWriteRecorder());
        // Raw stream: publication order, context still carrying its transaction manager.
        const stream = (this.eventBus as any).eventStream;
        stream.subscribe((e: any) => {
            try {
                if (!WATCHED_EVENTS.includes(e.constructor)) return;
                const ctx = e.ctx;
                const qr = ctx?.[TRANSACTION_MANAGER_KEY]?.queryRunner;
                push('published', e.constructor.name, txOf(qr), describeEvent(e));
            } catch {
                /* recorder never throws */
            }
        });
        for (const type of WATCHED_EVENTS) {
            this.eventBus.ofType(type).subscribe(e => {
                push('delivered-after-commit', e.constructor.name, null, describeEvent(e));
            });
        }
    }
}

@VendurePlugin({
    imports: [PluginCommonModule],
    providers: [EventRecorder],
})
export class EventRecorderPlugin {}
