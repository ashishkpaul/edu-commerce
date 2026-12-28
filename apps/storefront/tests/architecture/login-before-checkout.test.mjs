import assert from 'node:assert/strict';
import {readFile, access} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

// Source-level guards for ADR-021 Amendment 1 (login before checkout). They cannot replace the browser and
// server checks listed in the plan, but they stop the storefront drifting back to guest checkout.
const src = path.join(import.meta.dirname, '..', '..', 'src');
const read = file => readFile(path.join(src, file), 'utf8');

test('the checkout page sends a guest to sign-in and returns to checkout', async () => {
    const page = await read('features/checkout/routes/page.tsx');
    assert.match(page, /if \(!customer\)[\s\S]{0,200}redirect\(\{href: '\/sign-in\?redirectTo=\/checkout'/);
    assert.doesNotMatch(page, /isGuest/);
});

test('the guest contact step and the setCustomerForOrder action are gone', async () => {
    await assert.rejects(access(path.join(src, 'features/checkout/routes/steps/contact-step.tsx')));
    const actions = await read('features/checkout/routes/actions.ts');
    const graphql = await read('features/checkout/graphql.ts');
    assert.doesNotMatch(actions, /setCustomerForOrder/i);
    assert.doesNotMatch(graphql, /setCustomerForOrder/i);
});

test('no checkout component still branches on a guest', async () => {
    for (const file of ['checkout-flow.tsx', 'checkout-provider.tsx', 'steps/review-step.tsx', 'steps/shipping-address-step.tsx']) {
        assert.doesNotMatch(await read(`features/checkout/routes/${file}`), /isGuest/, file);
    }
});

test('the order confirmation page requires a signed-in buyer and returns to the order afterwards', async () => {
    const page = await read('features/orders/routes/order-confirmation.tsx');
    assert.match(page, /getActiveCustomerOrThrow\(\)/);
    assert.match(page, /redirectTo=\$\{encodeURIComponent\(`\/order-confirmation\/\$\{code\}`\)\}/);
});

test('order confirmation maps only the FORBIDDEN error code to 404 and does not swallow other failures', async () => {
    const page = await read('features/orders/routes/order-confirmation.tsx');
    assert.match(page, /error instanceof VendureGraphQLError && error\.hasCode\('FORBIDDEN'\)/);
    assert.doesNotMatch(page, /\.catch\(\(\) => null\)/);
    assert.doesNotMatch(page, /authorized to perform this action/);
    assert.match(page, /throw error;/);
});

test('the query helper keeps Vendure error codes', async () => {
    const api = await read('platform/vendure/api.ts');
    assert.match(api, /class VendureGraphQLError extends Error/);
    assert.match(api, /extensions\?\.code/);
    assert.match(api, /throw new VendureGraphQLError\(result\.errors\)/);
});

test('checkout and order confirmation do not treat a failed customer lookup as a guest', async () => {
    const customer = await read('features/account/customer.ts');
    const strict = customer.slice(customer.indexOf('export const getActiveCustomerOrThrow'));
    assert.ok(strict.length > 0 && customer.includes('getActiveCustomerOrThrow'));
    assert.doesNotMatch(strict, /catch/);
    for (const file of ['features/checkout/routes/page.tsx', 'features/orders/routes/order-confirmation.tsx']) {
        const page = await read(file);
        assert.match(page, /getActiveCustomerOrThrow\(\)/, file);
        assert.doesNotMatch(page, /\bgetActiveCustomer\(\)/, file);
    }
});

test('email verification sends the guest session token so the guest cart is merged', async () => {
    const actions = await read('features/authentication/routes/verify/actions.ts');
    assert.match(actions, /VerifyCustomerAccountMutation, \{[\s\S]*?\}, \{useAuthToken: true\}\)/);
});
