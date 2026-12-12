import gql from 'graphql-tag';

export const shopApiSchema = gql`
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
        PHYSICAL_GOODS
    }

    enum MarketplaceDeliveryMode {
        LIVE_SESSION
        DIGITAL_DOWNLOAD
        IN_PERSON
        ASYNC_SERVICE
        SHIPPED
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
        canListPhysicalGoods: Boolean!
        canUseBbb: Boolean!
        approvedAt: DateTime
    }

    type RegisterMarketplaceSellerResult {
        sellerId: ID!
        sellerName: String!
        readiness: SellerMarketplaceReadiness!
    }

    type SellerMarketplaceSummary {
        sellerId: ID!
        sellerName: String!
        channelId: ID!
        channelCode: String!
        publicHeadline: String
        status: SellerMarketplaceStatus!
        canAcceptPrepaidPayments: Boolean!
        canAcceptPostpaidEnquiries: Boolean!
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
        completionReportedAt: DateTime
        completionSummary: String
        buyerConfirmedAt: DateTime
        buyerDisputedAt: DateTime
        disputeCategory: String
        disputeReason: String
        disputeResolvedAt: DateTime
        disputeResolutionNotes: String
        reviewEligibilityCreatedAt: DateTime
    }

    type ServiceEnquiryList implements PaginatedList {
        items: [ServiceEnquiry!]!
        totalItems: Int!
    }

    type PostpaidConfirmationPreview {
        enquiryCode: String!
        sellerName: String!
        serviceTitle: String!
        completionReportedAt: DateTime
        completionSummary: String
        expiresAt: DateTime
        disclosureLabel: String!
    }

    input RegisterMarketplaceSellerInput {
        businessName: String!
        channelCode: String
        publicHeadline: String
        firstName: String!
        lastName: String!
        emailAddress: String!
        contactPhone: String!
        password: String!
    }

    input SubmitServiceEnquiryInput {
        productId: ID!
        productVariantId: ID
        buyerName: String!
        buyerEmail: String!
        buyerPhone: String
        message: String!
    }

    extend type Query {
        sellerMarketplaceSummary(channelCode: String!): SellerMarketplaceSummary
        myServiceEnquiries(skip: Int, take: Int): ServiceEnquiryList!
        inspectPostpaidCompletionToken(token: String!): PostpaidConfirmationPreview!
        sellerApplicationStatus(publicToken: String!): SellerApplicationResult
        sellerCategories: [SellerCategory!]!
    }

    extend type Mutation {
        registerMarketplaceSeller(
            input: RegisterMarketplaceSellerInput!
        ): RegisterMarketplaceSellerResult!
        verifySellerEmailToken(token: String!): SellerMarketplaceReadiness!
        submitServiceEnquiry(input: SubmitServiceEnquiryInput!): ServiceEnquiry!
        confirmPostpaidCompletion(token: String!): ServiceEnquiry!
        disputePostpaidCompletion(
            token: String!
            category: String!
            reason: String!
        ): ServiceEnquiry!

        """Start a seller application and send an email OTP. Replaces registerMarketplaceSeller in Phase 2."""
        startSellerApplication(input: StartSellerApplicationInput!): SellerApplicationResult!
        """Verify the email OTP and set the seller dashboard password. On success, auto-provisions Seller/Channel/Role/Admin."""
        verifySellerApplicationOtp(
            code: String!
            publicToken: String!
            password: String!
        ): SellerApplicationResult!
        """Resend the OTP (subject to resend cooldown)."""
        resendSellerApplicationOtp(publicToken: String!): SellerApplicationResult!
    }

    enum SellerApplicationStatus {
        PENDING_OTP
        EMAIL_VERIFIED
        PROVISIONING
        PROVISIONED
        PROVISIONING_FAILED
        EXPIRED
        REJECTED
    }

    type SellerApplicationResult {
        applicationId: ID!
        """Opaque session token returned once by startSellerApplication; null on other responses."""
        publicToken: String
        status: SellerApplicationStatus!
        """Null until PROVISIONED."""
        provisionedChannelCode: String
        """ISO timestamp — present while PENDING_OTP."""
        otpExpiresAt: DateTime
    }

    type SellerCategory {
        id: ID!
        code: String!
        name: String!
        description: String
        allowedClassifications: [MarketplaceServiceClassification!]
        sortOrder: Int!
    }

    input StartSellerApplicationInput {
        businessName: String!
        emailAddress: String!
        phone: String
        categoryCodes: [String!]
        """Google reCAPTCHA v3 token (required). Verified server-side; never logged."""
        captchaToken: String!
    }
`;
