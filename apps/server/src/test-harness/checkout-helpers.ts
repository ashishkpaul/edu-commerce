import { SimpleGraphQLClient } from '@vendure/testing';
import gql from 'graphql-tag';
import { BuyerFixture, MarketplaceFixture, SellerKey } from './marketplace-fixture';

/**
 * Shop API checkout steps for the baseline suites. Every helper returns the raw GraphQL result
 * (including error results) so a test can assert on a refusal as easily as on a success.
 */

const ORDER_FIELDS = gql`
    fragment E2eOrderFields on Order {
        id
        code
        state
        type
        active
        subTotalWithTax
        shippingWithTax
        totalWithTax
        totalQuantity
        lines {
            id
            quantity
            linePriceWithTax
            productVariant { id sku }
        }
        shippingLines {
            id
            priceWithTax
            shippingMethod { id code }
        }
        payments { id state amount method }
    }
`;

export async function addItem(shop: SimpleGraphQLClient, variantId: string, quantity: number) {
    const res = await shop.query(
        gql`
            mutation ($variantId: ID!, $quantity: Int!) {
                addItemToOrder(productVariantId: $variantId, quantity: $quantity) {
                    __typename
                    ...E2eOrderFields
                    ... on ErrorResult { errorCode message }
                    ... on InsufficientStockError { quantityAvailable order { ...E2eOrderFields } }
                    ... on OrderInterceptorError { interceptorError }
                }
            }
            ${ORDER_FIELDS}
        `,
        { variantId, quantity },
    );
    return res.addItemToOrder;
}

export async function setShippingAddress(shop: SimpleGraphQLClient, buyer: 'b1' | 'b2') {
    const city = buyer === 'b1' ? 'Delhi' : 'Mumbai';
    const postalCode = buyer === 'b1' ? '110001' : '400001';
    const res = await shop.query(
        gql`
            mutation ($input: CreateAddressInput!) {
                setOrderShippingAddress(input: $input) {
                    __typename
                    ... on Order { id }
                    ... on ErrorResult { errorCode message }
                }
            }
        `,
        { input: { fullName: 'Buyer', streetLine1: '10 Buyer Road', city, postalCode, countryCode: 'IN', phoneNumber: '9876500001' } },
    );
    return res.setOrderShippingAddress;
}

export async function eligibleShippingMethods(shop: SimpleGraphQLClient) {
    const res = await shop.query(gql`
        query { eligibleShippingMethods { id code name priceWithTax } }
    `);
    return res.eligibleShippingMethods as Array<{ id: string; code: string; name: string; priceWithTax: number }>;
}

export async function setShippingMethods(shop: SimpleGraphQLClient, ids: string[]) {
    const res = await shop.query(
        gql`
            mutation ($ids: [ID!]!) {
                setOrderShippingMethod(shippingMethodId: $ids) {
                    __typename
                    ...E2eOrderFields
                    ... on ErrorResult { errorCode message }
                }
            }
            ${ORDER_FIELDS}
        `,
        { ids },
    );
    return res.setOrderShippingMethod;
}

export async function transitionOrder(shop: SimpleGraphQLClient, state: string) {
    const res = await shop.query(
        gql`
            mutation ($state: String!) {
                transitionOrderToState(state: $state) {
                    __typename
                    ...E2eOrderFields
                    ... on OrderStateTransitionError { errorCode message transitionError fromState toState }
                }
            }
            ${ORDER_FIELDS}
        `,
        { state },
    );
    return res.transitionOrderToState;
}

export async function pay(shop: SimpleGraphQLClient, method: string, metadata: Record<string, unknown> = {}) {
    const res = await shop.query(
        gql`
            mutation ($input: PaymentInput!) {
                addPaymentToOrder(input: $input) {
                    __typename
                    ...E2eOrderFields
                    ... on ErrorResult { errorCode message }
                    ... on PaymentFailedError { paymentErrorMessage }
                    ... on PaymentDeclinedError { paymentErrorMessage }
                    ... on OrderStateTransitionError { transitionError fromState toState }
                }
            }
            ${ORDER_FIELDS}
        `,
        { input: { method, metadata } },
    );
    return res.addPaymentToOrder;
}

export async function activeOrder(shop: SimpleGraphQLClient) {
    const res = await shop.query(gql`
        query { activeOrder { ...E2eOrderFields } }
        ${ORDER_FIELDS}
    `);
    return res.activeOrder;
}

export async function adjustOrAbandonActiveOrder(shop: SimpleGraphQLClient) {
    const res = await shop.query(gql`
        mutation { removeAllOrderLines { __typename } }
    `);
    return res.removeAllOrderLines;
}

/** Variant IDs by SKU across all fixture sellers. */
export function variantId(fx: MarketplaceFixture, sku: string): string {
    for (const key of Object.keys(fx.sellers) as SellerKey[]) {
        const found = fx.sellers[key].variants[sku];
        if (found) return found.variantId;
    }
    throw new Error(`Unknown fixture SKU ${sku}`);
}

export interface CheckoutLine {
    sku: string;
    quantity: number;
}

/**
 * Adds the lines, sets the address and one shipping method per eligible seller method, and moves to
 * `ArrangingPayment`. Returns every intermediate result; it stops at the first refusal.
 */
export async function checkoutUpToPayment(
    fx: MarketplaceFixture,
    buyer: BuyerFixture,
    buyerKey: 'b1' | 'b2',
    lines: CheckoutLine[],
    options: { shipping?: 'all-eligible' | 'none' } = {},
) {
    const steps: Record<string, any> = {};
    for (const line of lines) {
        steps[`add:${line.sku}`] = await addItem(buyer.shop, variantId(fx, line.sku), line.quantity);
        if (steps[`add:${line.sku}`].__typename !== 'Order') return { steps, stoppedAt: `add:${line.sku}` };
    }
    steps.address = await setShippingAddress(buyer.shop, buyerKey);
    steps.eligible = await eligibleShippingMethods(buyer.shop);
    if ((options.shipping ?? 'all-eligible') === 'all-eligible' && steps.eligible.length) {
        steps.shipping = await setShippingMethods(
            buyer.shop,
            steps.eligible.map((m: { id: string }) => m.id),
        );
        if (steps.shipping.__typename !== 'Order') return { steps, stoppedAt: 'shipping' };
    }
    steps.arranging = await transitionOrder(buyer.shop, 'ArrangingPayment');
    return { steps, stoppedAt: steps.arranging.__typename === 'Order' ? undefined : 'arranging' };
}

/** Returns the buyer's active order to an empty cart so the next test starts clean. */
export async function resetCart(shop: SimpleGraphQLClient): Promise<void> {
    const current = await activeOrder(shop);
    if (!current) return;
    if (current.state !== 'AddingItems') {
        await transitionOrder(shop, 'AddingItems');
    }
    await shop.query(gql`
        mutation { removeAllOrderLines { __typename } }
    `);
}

/** Admin API read of an order with the fields the baseline suites assert on. */
export async function readOrder(admin: SimpleGraphQLClient, id: string) {
    const res = await admin.query(
        gql`
            query ($id: ID!) {
                order(id: $id) {
                    id code type state active
                    subTotalWithTax subTotal total totalWithTax shippingWithTax
                    channels { code }
                    customer { emailAddress }
                    lines { quantity linePriceWithTax productVariant { sku } }
                    shippingLines { priceWithTax shippingMethod { code } }
                    payments { state amount method }
                    aggregateOrder { id }
                    sellerOrders {
                        id code type state totalWithTax subTotalWithTax shippingWithTax
                        channels { code }
                        lines { quantity linePriceWithTax productVariant { sku } }
                        shippingLines { priceWithTax shippingMethod { code } }
                        payments { state amount }
                    }
                }
            }
        `,
        { id },
    );
    return res.order;
}
