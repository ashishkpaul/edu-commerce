export const RAZORPAY_COMMERCE_PLUGIN_OPTIONS = Symbol(
    'RAZORPAY_COMMERCE_PLUGIN_OPTIONS',
);

export const RAZORPAY_MARKETPLACE_PAYMENT_HANDLER_CODE = 'razorpay-marketplace';
export const RAZORPAY_SELLER_PAYMENT_HANDLER_CODE = 'razorpay-seller';

export const RAZORPAY_WEBHOOK_INBOX_QUEUE = 'razorpay-webhook-inbox';
export const RAZORPAY_ROUTE_TRANSFER_QUEUE = 'razorpay-route-transfers';

export const RAZORPAY_SIGNATURE_HEADER = 'x-razorpay-signature';
export const RAZORPAY_EVENT_ID_HEADER = 'x-razorpay-event-id';

export const DEFAULT_HTTP_TIMEOUT_MS = 10_000;
export const DEFAULT_WEBHOOK_MAX_ATTEMPTS = 5;
export const DEFAULT_WEBHOOK_LEASE_SECONDS = 120;
export const DEFAULT_PER_ORDER_FEE_PAISE = 500;
export const DEFAULT_LINKED_ACCOUNT_COOLING_HOURS = 24;
