import gql from 'graphql-tag';

export const razorpayAdminApiSchema = gql`
    enum RazorpayMode {
        test
        live
    }

    enum RazorpayAccountStatus {
        UNCONFIGURED
        TEST_VERIFIED
        LIVE_PENDING_VERIFY
        LIVE_ACTIVE
        SUSPENDED
    }

    enum LinkedAccountStatus {
        NOT_REGISTERED
        CREATED
        UNDER_REVIEW
        NEEDS_CLARIFICATION
        ACTIVATED
        SUSPENDED
    }

    enum RouteTransferStatus {
        PENDING
        HELD
        CREATED
        PROCESSED
        FAILED
        PARTIAL_REVERSED
        REVERSED
    }

    enum WebhookInboxStatus {
        PENDING
        PROCESSING
        PROCESSED
        IGNORED
        EXHAUSTED
    }

    enum ReconciliationStatus {
        MATCHED
        DRIFT
        PENDING
    }

    type SellerRazorpayAccountView {
        id: ID!
        channelId: ID!
        sellerId: ID!
        mode: RazorpayMode!
        status: RazorpayAccountStatus!
        isEnabled: Boolean!
        verified: Boolean!
        verifiedAt: DateTime
        maskedKeyId: String!
        hasWebhookSecret: Boolean!
        linkedAccountId: String
        linkedAccountStatus: LinkedAccountStatus!
        linkedAccountActivatedAt: DateTime
        lastError: String
        updatedAt: DateTime!
    }

    type RazorpayRouteTransferView {
        id: ID!
        channelId: ID!
        sellerChannelId: ID!
        aggregateOrderId: ID!
        sellerOrderId: ID!
        linkedAccountId: String
        razorpayPaymentId: String
        razorpayTransferId: String
        grossAmountMinorUnits: Int!
        nettedFeeMinorUnits: Int!
        transferAmountMinorUnits: Int!
        reversedAmountMinorUnits: Int!
        currencyCode: String!
        onHold: Boolean!
        status: RouteTransferStatus!
        attempts: Int!
        processedAt: DateTime
        lastError: String
        createdAt: DateTime!
        updatedAt: DateTime!
    }

    type RazorpaySettlementBatchView {
        id: ID!
        channelId: ID!
        settlementId: String!
        amountMinorUnits: Int!
        feeMinorUnits: Int!
        taxMinorUnits: Int!
        currencyCode: String!
        utr: String
        settledAt: DateTime
        status: ReconciliationStatus!
        driftAmountMinorUnits: Int!
        matchedTransferCount: Int!
        updatedAt: DateTime!
    }

    type RazorpayFeeLedgerEntryView {
        id: ID!
        channelId: ID!
        aggregateOrderId: ID
        sellerOrderId: ID
        entryType: String!
        bearer: String!
        mode: String!
        amountMinorUnits: Int!
        taxMinorUnits: Int!
        currencyCode: String!
        razorpayEntityId: String
        notes: String
        createdAt: DateTime!
    }

    type RazorpayWebhookInboxView {
        id: ID!
        channelId: ID!
        channelToken: String!
        scope: String!
        eventId: String!
        eventType: String!
        status: WebhookInboxStatus!
        attempts: Int!
        maxAttempts: Int!
        processedAt: DateTime
        lastError: String
        createdAt: DateTime!
    }

    input ConfigureMyRazorpayAccountInput {
        mode: RazorpayMode!
        keyId: String!
        keySecret: String!
        webhookSecret: String
    }

    input RegisterLinkedAccountRemoteInput {
        email: String!
        phone: String!
        legalBusinessName: String!
        businessType: String!
    }

    input RegisterSellerLinkedAccountInput {
        sellerChannelId: ID!
        linkedAccountId: String
        createRemotePayload: RegisterLinkedAccountRemoteInput
    }

    extend type Query {
        myRazorpayMerchantAccounts: [SellerRazorpayAccountView!]!

        razorpayRouteTransfers(
            aggregateOrderId: ID
            status: RouteTransferStatus
        ): [RazorpayRouteTransferView!]!

        razorpaySettlementBatches: [RazorpaySettlementBatchView!]!

        razorpayFeeLedger(aggregateOrderId: ID): [RazorpayFeeLedgerEntryView!]!

        razorpayWebhookInbox(status: WebhookInboxStatus): [RazorpayWebhookInboxView!]!
    }

    extend type Mutation {
        configureMyRazorpayAccount(
            input: ConfigureMyRazorpayAccountInput!
        ): SellerRazorpayAccountView!

        verifyMyRazorpayAccount(mode: RazorpayMode!): SellerRazorpayAccountView!

        toggleMyRazorpayAccount(
            mode: RazorpayMode!
            enabled: Boolean!
        ): SellerRazorpayAccountView!

        registerSellerRazorpayLinkedAccount(
            input: RegisterSellerLinkedAccountInput!
        ): SellerRazorpayAccountView!

        syncSellerRazorpayLinkedAccountStatus(
            sellerChannelId: ID!
        ): SellerRazorpayAccountView!

        retryRazorpayRouteTransfer(transferId: ID!): RazorpayRouteTransferView!

        releaseHeldRazorpaySettlement(
            aggregateOrderId: ID!
        ): [RazorpayRouteTransferView!]!

        runRazorpayReconciliation: [RazorpaySettlementBatchView!]!
    }
`;
