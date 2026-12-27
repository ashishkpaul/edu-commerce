import { DefaultGuestCheckoutStrategy, DefaultOrderByCodeAccessStrategy, OrderOptions } from '@vendure/core';

/**
 * Checkout policy: a buyer must be logged in to enter checkout, pay and read an order (ADR-021 Amendment 1,
 * DEC-103). Both settings are Vendure's own strategies; nothing custom.
 *
 * - `allowGuestCheckouts: false`: a guest cannot attach contact details to an Order (`setCustomerForOrder`
 *   returns `GuestCheckoutError`), and Vendure's default order process refuses `ArrangingPayment` for an Order
 *   without a Customer. Guest browsing and guest carts are unaffected, and a guest cart is merged on login.
 * - `DefaultOrderByCodeAccessStrategy('0s')`: no anonymous access to an Order by its code. The logged-in owner
 *   keeps access at any time; another logged-in buyer is refused.
 *
 * These are policy constants, not environment variables. The e2e suite imports this factory so its tests run
 * against exactly the objects the application uses.
 */
export function createCheckoutPolicyOrderOptions(): Pick<OrderOptions, 'guestCheckoutStrategy' | 'orderByCodeAccessStrategy'> {
    return {
        guestCheckoutStrategy: new DefaultGuestCheckoutStrategy({ allowGuestCheckouts: false }),
        orderByCodeAccessStrategy: new DefaultOrderByCodeAccessStrategy('0s'),
    };
}
