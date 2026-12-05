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
        sellerApplicationStatus(applicationId: ID!): SellerApplicationResult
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
        """Verify the email OTP. On success, auto-provisions Seller/Channel/Role/Admin."""
        verifySellerApplicationOtp(code: String!, applicationId: ID!): SellerApplicationResult!
        """Resend the OTP (subject to resend cooldown)."""
        resendSellerApplicationOtp(applicationId: ID!): SellerApplicationResult!
    }

    enum SellerApplicationStatus {
        PENDING_OTP
        EMAIL_VERIFIED
        PROVISIONED
        EXPIRED
        REJECTED
    }

    type SellerApplicationResult {
        applicationId: ID!
        status: SellerApplicationStatus!
        """Null until PROVISIONED."""
        provisionedChannelCode: String
        """ISO timestamp — present while PENDING_OTP."""
        otpExpiresAt: DateTime
    }

    input StartSellerApplicationInput {
        businessName: String!
        emailAddress: String!
        phone: String
        password: String!
        """Google reCAPTCHA v3 token (required). Verified server-side; never logged."""
        captchaToken: String!
    }
`;
