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
    assert.match(page, /getActiveCustomer\(\)/);
    assert.match(page, /redirectTo=\$\{encodeURIComponent\(`\/order-confirmation\/\$\{code\}`\)\}/);
});

test('order confirmation maps only the Forbidden error to 404 and does not swallow other failures', async () => {
    const page = await read('features/orders/routes/order-confirmation.tsx');
    assert.match(page, /VENDURE_FORBIDDEN_MESSAGE/);
    assert.doesNotMatch(page, /\.catch\(\(\) => null\)/);
    assert.match(page, /throw error;/);
});

test('email verification sends the guest session token so the guest cart is merged', async () => {
    const actions = await read('features/authentication/routes/verify/actions.ts');
    assert.match(actions, /VerifyCustomerAccountMutation, \{[\s\S]*?\}, \{useAuthToken: true\}\)/);
});
