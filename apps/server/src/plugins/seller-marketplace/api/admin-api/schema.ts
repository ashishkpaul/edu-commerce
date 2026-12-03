import gql from 'graphql-tag';

export const adminApiSchema = gql`
    enum SellerMarketplaceStatus {
        PENDING_CONTACT_VERIFICATION
        CONTACT_VERIFIED
        PENDING_REVIEW
        ACTIVE
        SUSPENDED
        REJECTED
    }

    enum MarketplaceServiceClassification {
        PREPAID_SERVICE
        POSTPAID_SERVICE
        DIGITAL_DOWNLOAD
    }

    enum MarketplaceDeliveryMode {
        LIVE_SESSION
        DIGITAL_DOWNLOAD
        IN_PERSON
        ASYNC_SERVICE
    }

    enum MarketplacePricingDisplayMode {
        FIXED
        FROM
        INDICATIVE
        ON_REQUEST
    }

    enum ServiceEnquiryStatus {
        NEW
        ACKNOWLEDGED
        CONTACTED
        CONVERTED
        CLOSED
        COMPLETION_REPORTED
        BUYER_CONFIRMED
        BUYER_DISPUTED
        REVIEW_ELIGIBLE
        UNDER_REVIEW
        REVIEW_SUBMITTED
    }

    type SellerMarketplaceReadiness {
        sellerId: ID!
        sellerName: String!
        channelId: ID
        status: SellerMarketplaceStatus!
        emailVerified: Boolean!
        phoneVerified: Boolean!
        testIntegrationVerified: Boolean!
        liveCredentialsConfigured: Boolean!
        livePaymentsEnabled: Boolean!
        canPublishListings: Boolean!
        canAcceptPrepaidPayments: Boolean!
        canAcceptPostpaidEnquiries: Boolean!
        canUseBbb: Boolean!
        approvedAt: DateTime
        statusReason: String
    }

    type SellerVerificationQueueItem {
        sellerId: ID!
        sellerName: String!
        channelId: ID
        channelCode: String
        contactEmail: String
        contactPhone: String
        readiness: SellerMarketplaceReadiness!
    }

    type SellerLifecycleAudit implements Node {
        id: ID!
        createdAt: DateTime!
        updatedAt: DateTime!
        sellerId: ID!
        channelId: ID
        actorAdministratorId: ID
        actorType: String!
        previousStatus: SellerMarketplaceStatus
        newStatus: SellerMarketplaceStatus!
        reason: String
    }

    type ServiceEnquiry implements Node {
        id: ID!
        createdAt: DateTime!
        updatedAt: DateTime!
        code: String!
        sellerId: ID!
        channelId: ID!
        productId: ID!
        productVariantId: ID
        buyerCustomerId: ID
        buyerName: String!
        buyerEmail: String!
        buyerPhone: String
        message: String!
        pricingDisplayModeSnapshot: MarketplacePricingDisplayMode!
        indicativePriceSnapshot: String
        status: ServiceEnquiryStatus!
        acknowledgedAt: DateTime
        contactedAt: DateTime
        convertedAt: DateTime
        closedAt: DateTime
        notificationSentAt: DateTime
        completionReportedAt: DateTime
        completionReportedByAdministratorId: ID
        completionSummary: String
        buyerConfirmationExpiresAt: DateTime
        buyerConfirmedAt: DateTime
        buyerDisputedAt: DateTime
        disputeCategory: String
        disputeReason: String
        disputeResolvedAt: DateTime
        disputeResolvedByAdministratorId: ID
        disputeResolutionNotes: String
        reviewEligibilityCreatedAt: DateTime
    }

    type ServiceEnquiryList implements PaginatedList {
        items: [ServiceEnquiry!]!
        totalItems: Int!
    }

    type ServiceEnquiryAudit implements Node {
        id: ID!
        createdAt: DateTime!
        updatedAt: DateTime!
        enquiryId: ID!
        channelId: ID!
        actorType: String!
        actorId: ID
        previousStatus: ServiceEnquiryStatus
        newStatus: ServiceEnquiryStatus!
        note: String
    }

    type OtpDispatchResult {
        expiresAt: DateTime!
    }

    extend type Query {
        mySellerReadiness: SellerMarketplaceReadiness!
        sellerVerificationQueue(statuses: [SellerMarketplaceStatus!]): [SellerVerificationQueueItem!]!
        sellerLifecycleAudits(sellerId: ID!): [SellerLifecycleAudit!]!
        serviceEnquiries(skip: Int, take: Int): ServiceEnquiryList!
        serviceEnquiry(id: ID!): ServiceEnquiry
        serviceEnquiryAudits(enquiryId: ID!): [ServiceEnquiryAudit!]!
        disputedPostpaidEnquiries(skip: Int, take: Int): ServiceEnquiryList!
    }

    extend type Mutation {
        initiateSellerEmailVerification: OtpDispatchResult!
        initiateSellerPhoneOtp(phoneNumber: String): OtpDispatchResult!
        verifySellerPhoneOtp(otp: String!): SellerMarketplaceReadiness!
        approveSeller(sellerId: ID!, reason: String): SellerMarketplaceReadiness!
        rejectSeller(sellerId: ID!, reason: String!): SellerMarketplaceReadiness!
        suspendSeller(sellerId: ID!, reason: String!): SellerMarketplaceReadiness!
        reactivateSeller(sellerId: ID!, reason: String): SellerMarketplaceReadiness!
        acknowledgeServiceEnquiry(id: ID!, note: String): ServiceEnquiry!
        markServiceEnquiryContacted(id: ID!, note: String): ServiceEnquiry!
        convertServiceEnquiry(id: ID!, note: String): ServiceEnquiry!
        closeServiceEnquiry(id: ID!, note: String): ServiceEnquiry!
        reportPostpaidCompletion(enquiryId: ID!, completionSummary: String): ServiceEnquiry!
        resolvePostpaidCompletionDispute(
            enquiryId: ID!
            approveReviewEligibility: Boolean!
            resolutionNotes: String!
        ): ServiceEnquiry!
    }
`;
