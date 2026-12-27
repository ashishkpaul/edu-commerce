import { EventBus, InitialData, LanguageCode, VendureConfig } from '@vendure/core';
import { SimpleGraphQLClient, TestServer } from '@vendure/testing';
import gql from 'graphql-tag';
import { SellerApplicationOtpEvent } from '../contracts/events/seller-events';
import { decryptVerificationToken } from '../email/configuration/email.token-encryption';
import { newClient } from './e2e-clients';

/**
 * Deterministic marketplace fixture for the PR B baseline suites
 * (docs/testing/PR-B-BASELINE-TEST-PLAN.md section 2.3).
 *
 * Everything is created through supported APIs: Shop API for seller applications, customers and
 * orders; Admin API for catalogue, payment methods, zones and customers. IDs are never hard-coded:
 * tests look entities up by the codes and names below. No SQL, no direct repository writes.
 *
 * The only shortcut is `setPaymentReadiness`, which stands in for the Razorpay credential check
 * (not authorised, not booted). It lives here, in the test harness, is never imported by application
 * code, records the fields it changes and returns the exact before/after difference.
 */

export const INITIAL_DATA: InitialData = {
    defaultLanguage: LanguageCode.en,
    defaultZone: 'Asia',
    taxRates: [{ name: 'No tax', percentage: 0 }],
    shippingMethods: [],
    paymentMethods: [],
    countries: [{ name: 'India', code: 'IN', zone: 'Asia' }],
    collections: [],
};

export const SELLER_PASSWORD = 'E2e-seller-pass-1';
export const BUYER_PASSWORD = 'E2e-buyer-pass-1';

export type SellerKey = 'A' | 'B' | 'U';

export interface FixtureVariant {
    productId: string;
    variantId: string;
    sku: string;
}

export interface SellerFixture {
    key: SellerKey;
    businessName: string;
    email: string;
    sellerId: string;
    channelId: string;
    channelCode: string;
    channelToken: string;
    /** Administrator client, logged in as the seller owner, scoped to the seller Channel. */
    admin: SimpleGraphQLClient;
    variants: Record<string, FixtureVariant>;
}

export interface BuyerFixture {
    email: string;
    customerId: string;
    /** Shop client scoped to the Default Channel, logged in as this buyer. */
    shop: SimpleGraphQLClient;
}

export interface MarketplaceFixture {
    config: Required<VendureConfig>;
    server: TestServer;
    defaultToken: string;
    superAdmin: SimpleGraphQLClient;
    sellers: Record<SellerKey, SellerFixture>;
    buyers: { b1: BuyerFixture; b2: BuyerFixture };
    paymentMethodCode: string;
    zoneId: string;
}

export interface ReadinessChange {
    sellerKey: SellerKey;
    /** Only the fields that differ, as `[before, after]`. */
    changed: Record<string, [unknown, unknown]>;
}

const SELLER_SPECS: Array<{ key: SellerKey; businessName: string; email: string }> = [
    { key: 'A', businessName: 'Alpha Academy', email: 'alpha@example.test' },
    { key: 'B', businessName: 'Beta Books', email: 'beta@example.test' },
    { key: 'U', businessName: 'Unready Institute', email: 'unready@example.test' },
];

interface ProductSpec {
    code: string;
    name: string;
    classification: 'PHYSICAL_GOODS' | 'PREPAID_SERVICE' | 'POSTPAID_SERVICE';
    sku: string;
    /** Price in paise. */
    price: number;
    stock?: number;
    /** Second variant on the same product (physical goods only). */
    extraVariant?: { sku: string; price: number; stock: number };
}

export const CATALOGUE: Record<SellerKey, ProductSpec[]> = {
    A: [
        {
            code: 'A-PHYS',
            name: 'Alpha Workbook',
            classification: 'PHYSICAL_GOODS',
            sku: 'A-PHYS-1',
            price: 50000,
            stock: 10,
            extraVariant: { sku: 'A-PHYS-2', price: 80000, stock: 2 },
        },
        { code: 'A-SVC', name: 'Alpha Live Class', classification: 'PREPAID_SERVICE', sku: 'A-SVC-1', price: 100000 },
    ],
    B: [
        { code: 'B-PHYS', name: 'Beta Textbook', classification: 'PHYSICAL_GOODS', sku: 'B-PHYS-1', price: 30000, stock: 5 },
        { code: 'B-SVC', name: 'Beta Tutoring', classification: 'PREPAID_SERVICE', sku: 'B-SVC-1', price: 70000 },
        { code: 'B-POST', name: 'Beta Consultation', classification: 'POSTPAID_SERVICE', sku: 'B-POST-1', price: 20000 },
    ],
    U: [
        { code: 'U-PHYS', name: 'Unready Notes', classification: 'PHYSICAL_GOODS', sku: 'U-PHYS-1', price: 10000, stock: 3 },
        { code: 'U-SVC', name: 'Unready Seminar', classification: 'PREPAID_SERVICE', sku: 'U-SVC-1', price: 15000 },
    ],
};

/** Subscribes to the seller-application OTP event and decrypts it with the application's own function. */
export function captureApplicationOtps(server: TestServer): Record<string, string> {
    const otps: Record<string, string> = {};
    server.app
        .get(EventBus)
        .ofType(SellerApplicationOtpEvent)
        .subscribe(async event => {
            otps[event.payload.recipientEmail] = await decryptVerificationToken(event.payload.encryptedOtp);
        });
    return otps;
}

async function waitFor<T>(read: () => T | undefined, what: string, timeoutMs = 10_000): Promise<T> {
    const start = Date.now();
    for (;;) {
        const value = read();
        if (value !== undefined) return value;
        if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${what}`);
        await new Promise(resolve => setTimeout(resolve, 50));
    }
}

export interface BuildOptions {
    /**
     * `apply` (default): Seller A, B and U are payment-ready after the build (the shortcut is applied).
     * `defer`: the fixture is built with the shortcut applied for catalogue creation and then
     * **revoked for U only**, so U stays unready at checkout. A and B stay ready.
     */
    readiness?: 'apply' | 'defer';
}

export async function buildMarketplaceFixture(
    config: Required<VendureConfig>,
    server: TestServer,
    options: BuildOptions = {},
): Promise<MarketplaceFixture> {
    const defaultToken = config.defaultChannelToken as string;
    const superAdmin = newClient(config, 'admin');
    await superAdmin.asSuperAdmin();
    const otps = captureApplicationOtps(server);

    // --- Zone, currency and payment method (Default Channel) -------------------------------------
    const { zones } = await superAdmin.query(gql`
        query { zones { items { id name } } }
    `);
    const zoneId: string = zones.items.find((z: { name: string }) => z.name === 'Asia').id;
    await superAdmin.query(
        gql`
            mutation ($input: UpdateChannelInput!) {
                updateChannel(input: $input) {
                    __typename
                    ... on Channel { id }
                    ... on ErrorResult { message }
                }
            }
        `,
        {
            input: {
                id: (await defaultChannelId(superAdmin)),
                defaultTaxZoneId: zoneId,
                defaultShippingZoneId: zoneId,
                currencyCode: 'INR',
                availableCurrencyCodes: ['INR'],
                defaultCurrencyCode: 'INR',
            },
        },
    );
    const paymentMethodCode = 'e2e-dummy-payment';
    const pm = await superAdmin.query(
        gql`
            mutation ($input: CreatePaymentMethodInput!) {
                createPaymentMethod(input: $input) { id code enabled }
            }
        `,
        {
            input: {
                code: paymentMethodCode,
                enabled: true,
                handler: { code: 'dummy-payment-handler', arguments: [{ name: 'automaticSettle', value: 'true' }] },
                translations: [{ languageCode: 'en', name: 'E2E dummy payment', description: '' }],
            },
        },
    );
    if (!pm.createPaymentMethod?.id) throw new Error('Payment method was not created');

    // --- Sellers through the real application flow ----------------------------------------------
    const sellers = {} as Record<SellerKey, SellerFixture>;
    for (const spec of SELLER_SPECS) {
        sellers[spec.key] = await provisionSeller(config, server, superAdmin, otps, spec, zoneId);
    }

    // --- Pickup profile (the real route), readiness shortcut, then catalogue --------------------
    for (const key of ['A', 'B', 'U'] as SellerKey[]) {
        const seller = sellers[key];
        await configurePickupProfile(seller);
        await setPaymentReadiness(superAdmin, seller, true);
        await createCatalogue(seller, key);
    }
    if ((options.readiness ?? 'apply') === 'defer') {
        await setPaymentReadiness(superAdmin, sellers.U, false);
    }

    // --- Buyers ---------------------------------------------------------------------------------
    const b1 = await createBuyer(config, superAdmin, defaultToken, 'buyer1@example.test', 'Buyer One', '110001', 'Delhi');
    const b2 = await createBuyer(config, superAdmin, defaultToken, 'buyer2@example.test', 'Buyer Two', '400001', 'Mumbai');

    return { config, server, defaultToken, superAdmin, sellers, buyers: { b1, b2 }, paymentMethodCode, zoneId };
}

async function defaultChannelId(superAdmin: SimpleGraphQLClient): Promise<string> {
    const { channels } = await superAdmin.query(gql`
        query { channels { items { id code } } }
    `);
    return channels.items.find((c: { code: string }) => c.code === '__default_channel__').id;
}

async function provisionSeller(
    config: Required<VendureConfig>,
    server: TestServer,
    superAdmin: SimpleGraphQLClient,
    otps: Record<string, string>,
    spec: { key: SellerKey; businessName: string; email: string },
    zoneId: string,
): Promise<SellerFixture> {
    const shop = newClient(config, 'shop');
    const start = await shop.query(
        gql`
            mutation ($input: StartSellerApplicationInput!) {
                startSellerApplication(input: $input) { publicToken status }
            }
        `,
        { input: { businessName: spec.businessName, emailAddress: spec.email, captchaToken: 'e2e-not-checked-in-dev' } },
    );
    const code = await waitFor(() => otps[spec.email], `OTP for ${spec.email}`);
    const verified = await shop.query(
        gql`
            mutation ($code: String!, $token: String!, $password: String!) {
                verifySellerApplicationOtp(code: $code, publicToken: $token, password: $password) {
                    status
                    provisionedChannelCode
                }
            }
        `,
        { code, token: start.startSellerApplication.publicToken, password: SELLER_PASSWORD },
    );
    if (verified.verifySellerApplicationOtp.status !== 'PROVISIONED') {
        throw new Error(`Seller ${spec.key} was not provisioned: ${verified.verifySellerApplicationOtp.status}`);
    }
    const channelCode: string = verified.verifySellerApplicationOtp.provisionedChannelCode;
    const { channels } = await superAdmin.query(gql`
        query { channels { items { id code token seller { id name } } } }
    `);
    const channel = channels.items.find((c: { code: string }) => c.code === channelCode);
    // Seller Channels need the same zones and currency as the Default Channel to price orders.
    await superAdmin.query(
        gql`
            mutation ($input: UpdateChannelInput!) {
                updateChannel(input: $input) { __typename ... on Channel { id } ... on ErrorResult { message } }
            }
        `,
        {
            input: {
                id: channel.id,
                defaultTaxZoneId: zoneId,
                defaultShippingZoneId: zoneId,
                currencyCode: 'INR',
                availableCurrencyCodes: ['INR'],
                defaultCurrencyCode: 'INR',
            },
        },
    );
    const admin = newClient(config, 'admin', channel.token);
    await admin.asUserWithCredentials(spec.email, SELLER_PASSWORD);
    return {
        key: spec.key,
        businessName: spec.businessName,
        email: spec.email,
        sellerId: channel.seller.id,
        channelId: channel.id,
        channelCode,
        channelToken: channel.token,
        admin,
        variants: {},
    };
}

async function createCatalogue(seller: SellerFixture, key: SellerKey): Promise<void> {
    for (const spec of CATALOGUE[key]) {
        const isPhysical = spec.classification === 'PHYSICAL_GOODS';
        const created = await seller.admin.query(
            gql`
                mutation ($input: CreateProductInput!) {
                    createProduct(input: $input) { id }
                }
            `,
            {
                input: {
                    enabled: true,
                    translations: [
                        { languageCode: 'en', name: spec.name, slug: spec.code.toLowerCase(), description: spec.name },
                    ],
                    customFields: {
                        serviceClassification: spec.classification,
                        deliveryMode: isPhysical ? 'SHIPPED' : 'LIVE_SESSION',
                        pricingDisplayMode: 'FIXED',
                    },
                },
            },
        );
        const productId: string = created.createProduct.id;
        const variants = [{ sku: spec.sku, price: spec.price, stock: spec.stock }];
        if (spec.extraVariant) variants.push({ sku: spec.extraVariant.sku, price: spec.extraVariant.price, stock: spec.extraVariant.stock });
        const res = await seller.admin.query(
            gql`
                mutation ($input: [CreateProductVariantInput!]!) {
                    createProductVariants(input: $input) { id sku }
                }
            `,
            {
                input: variants.map(v => ({
                    productId,
                    sku: v.sku,
                    price: v.price,
                    trackInventory: isPhysical ? 'TRUE' : 'FALSE',
                    stockOnHand: v.stock ?? 0,
                    translations: [{ languageCode: 'en', name: `${spec.name} ${v.sku}` }],
                })),
            },
        );
        for (const v of res.createProductVariants) {
            seller.variants[v.sku] = { productId, variantId: v.id, sku: v.sku };
        }
    }
}

async function createBuyer(
    config: Required<VendureConfig>,
    superAdmin: SimpleGraphQLClient,
    defaultToken: string,
    email: string,
    fullName: string,
    postalCode: string,
    city: string,
): Promise<BuyerFixture> {
    const [firstName, lastName] = fullName.split(' ');
    const created = await superAdmin.query(
        gql`
            mutation ($input: CreateCustomerInput!, $password: String) {
                createCustomer(input: $input, password: $password) {
                    __typename
                    ... on Customer { id }
                    ... on ErrorResult { message }
                }
            }
        `,
        { input: { emailAddress: email, firstName, lastName }, password: BUYER_PASSWORD },
    );
    if (created.createCustomer.__typename !== 'Customer') {
        throw new Error(`Customer ${email} not created: ${created.createCustomer.message}`);
    }
    const customerId: string = created.createCustomer.id;
    await superAdmin.query(
        gql`
            mutation ($id: ID!, $input: CreateAddressInput!) {
                createCustomerAddress(customerId: $id, input: $input) { id }
            }
        `,
        {
            id: customerId,
            input: {
                fullName,
                streetLine1: '10 Buyer Road',
                city,
                postalCode,
                countryCode: 'IN',
                defaultShippingAddress: true,
                defaultBillingAddress: true,
            },
        },
    );
    const shop = newClient(config, 'shop', defaultToken);
    await shop.asUserWithCredentials(email, BUYER_PASSWORD);
    return { email, customerId, shop };
}

/**
 * Fixture shortcut standing in for the Razorpay credential check (test mode, network, not
 * authorised). Records the seller's readiness fields before and after and returns only the
 * difference, so a test can assert that exactly `testIntegrationVerified` changed and nothing else.
 */
export async function setPaymentReadiness(
    superAdmin: SimpleGraphQLClient,
    seller: Pick<SellerFixture, 'key' | 'sellerId'>,
    ready: boolean,
): Promise<ReadinessChange> {
    const before = await readSellerFields(superAdmin, seller.sellerId);
    await superAdmin.query(
        gql`
            mutation ($input: UpdateSellerInput!) {
                updateSeller(input: $input) { id }
            }
        `,
        { input: { id: seller.sellerId, customFields: { testIntegrationVerified: ready } } },
    );
    const after = await readSellerFields(superAdmin, seller.sellerId);
    const changed: Record<string, [unknown, unknown]> = {};
    for (const field of Object.keys(after)) {
        if (before[field] !== after[field]) changed[field] = [before[field], after[field]];
    }
    return { sellerKey: seller.key, changed };
}

export async function readSellerFields(
    superAdmin: SimpleGraphQLClient,
    sellerId: string,
): Promise<Record<string, unknown>> {
    const { seller } = await superAdmin.query(
        gql`
            query ($id: ID!) {
                seller(id: $id) {
                    customFields {
                        status
                        emailVerified
                        phoneVerified
                        testIntegrationVerified
                        liveCredentialsConfigured
                        livePaymentsEnabled
                        shipFromPostalCode
                        shippingConfiguredAt
                    }
                }
            }
        `,
        { id: sellerId },
    );
    return { ...seller.customFields };
}

/**
 * Test-only reversal for B1.9b: clears the seller's shipping configuration so the physical-goods
 * readiness rejection can be shown. The way back is the real route (`upsertMySellerPickupProfile`),
 * never this helper. It can only make a seller *less* ready.
 */
export async function clearShippingConfiguration(
    superAdmin: SimpleGraphQLClient,
    seller: Pick<SellerFixture, 'key' | 'sellerId'>,
): Promise<ReadinessChange> {
    const before = await readSellerFields(superAdmin, seller.sellerId);
    await superAdmin.query(
        gql`
            mutation ($input: UpdateSellerInput!) {
                updateSeller(input: $input) { id }
            }
        `,
        { input: { id: seller.sellerId, customFields: { shippingConfiguredAt: null, shipFromPostalCode: null } } },
    );
    const after = await readSellerFields(superAdmin, seller.sellerId);
    const changed: Record<string, [unknown, unknown]> = {};
    for (const field of Object.keys(after)) {
        if (before[field] !== after[field]) changed[field] = [before[field], after[field]];
    }
    return { sellerKey: seller.key, changed };
}

export async function configurePickupProfile(seller: SellerFixture): Promise<void> {
    await seller.admin.query(
        gql`
            mutation ($input: UpsertSellerPickupProfileInput!) {
                upsertMySellerPickupProfile(input: $input) { postalCode }
            }
        `,
        {
            input: {
                contactName: `${seller.businessName} Contact`,
                contactPhone: '+919876543210',
                addressLine1: '1 Test Street',
                city: 'Delhi',
                district: 'New Delhi',
                stateCode: 'DL',
                postalCode: '110001',
            },
        },
    );
}
