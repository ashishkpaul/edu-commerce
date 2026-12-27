import { SimpleGraphQLClient } from '@vendure/testing';
import gql from 'graphql-tag';
import { MarketplaceFixture } from './marketplace-fixture';
import { variantId } from './checkout-helpers';

export interface StockSnapshot {
    stockOnHand: number;
    stockAllocated: number;
    /** Movement types with signed quantities in creation order, e.g. `ALLOCATION:2`. */
    movements: string[];
}

/** Admin API stock read for a fixture SKU (Super Admin, Default Channel view: sums the stock levels). */
export async function stockOf(fx: MarketplaceFixture, sku: string): Promise<StockSnapshot> {
    const res = await fx.superAdmin.query(
        gql`
            query ($id: ID!) {
                productVariant(id: $id) {
                    stockOnHand
                    stockAllocated
                    stockMovements(options: { take: 100 }) {
                        items {
                            __typename
                            ... on StockMovement { type quantity }
                        }
                    }
                }
            }
        `,
        { id: variantId(fx, sku) },
    );
    const v = res.productVariant;
    return {
        stockOnHand: v.stockOnHand,
        stockAllocated: v.stockAllocated,
        movements: v.stockMovements.items.map((m: any) => `${m.type}:${m.quantity}`),
    };
}

/** Stock reads for several SKUs at once, as a plain object. */
export async function stockOfAll(fx: MarketplaceFixture, skus: string[]): Promise<Record<string, StockSnapshot>> {
    const out: Record<string, StockSnapshot> = {};
    for (const sku of skus) out[sku] = await stockOf(fx, sku);
    return out;
}

export async function addManualFulfilment(
    admin: SimpleGraphQLClient,
    lines: Array<{ orderLineId: string; quantity: number }>,
    trackingCode = 'E2E-TRACK-1',
) {
    const res = await admin.query(
        gql`
            mutation ($input: FulfillOrderInput!) {
                addFulfillmentToOrder(input: $input) {
                    __typename
                    ... on Fulfillment { id state }
                    ... on ErrorResult { errorCode message }
                }
            }
        `,
        {
            input: {
                lines,
                handler: {
                    code: 'manual-fulfillment',
                    arguments: [
                        { name: 'method', value: 'post' },
                        { name: 'trackingCode', value: trackingCode },
                    ],
                },
            },
        },
    );
    return res.addFulfillmentToOrder;
}

export async function transitionFulfilment(admin: SimpleGraphQLClient, id: string, state: string) {
    const res = await admin.query(
        gql`
            mutation ($id: ID!, $state: String!) {
                transitionFulfillmentToState(id: $id, state: $state) {
                    __typename
                    ... on Fulfillment { id state }
                    ... on ErrorResult { errorCode message }
                    ... on FulfillmentStateTransitionError { transitionError fromState toState }
                }
            }
        `,
        { id, state },
    );
    return res.transitionFulfillmentToState;
}

/** Admin read of an order as the given administrator: state, lines, fulfilments. */
export async function readOrderAs(admin: SimpleGraphQLClient, id: string) {
    const res = await admin.query(
        gql`
            query ($id: ID!) {
                order(id: $id) {
                    id type state
                    lines { id quantity productVariant { sku } }
                    fulfillments { id state lines { orderLineId quantity } }
                }
            }
        `,
        { id },
    );
    return res.order;
}
