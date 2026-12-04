export const MY_SELLER_READINESS_QUERY = /* GraphQL */ `
    query MySellerReadiness {
        mySellerReadiness {
            sellerId
            sellerName
            channelId
            status
            emailVerified
            phoneVerified
            testIntegrationVerified
            liveCredentialsConfigured
            livePaymentsEnabled
            canPublishListings
            canAcceptPrepaidPayments
            canAcceptPostpaidEnquiries
            canUseBbb
            approvedAt
            statusReason
        }
    }
`;

export const SELLER_VERIFICATION_QUEUE_QUERY = /* GraphQL */ `
    query SellerVerificationQueue($statuses: [SellerMarketplaceStatus!]) {
        sellerVerificationQueue(statuses: $statuses) {
            sellerId
            sellerName
            channelId
            channelCode
            contactEmail
            contactPhone
            readiness {
                sellerId
                sellerName
                channelId
                status
                emailVerified
                phoneVerified
                testIntegrationVerified
                liveCredentialsConfigured
                livePaymentsEnabled
                canPublishListings
                canAcceptPrepaidPayments
                canAcceptPostpaidEnquiries
                canUseBbb
                approvedAt
                statusReason
            }
        }
    }
`;

export const APPROVE_SELLER_MUTATION = /* GraphQL */ `
    mutation ApproveSeller($sellerId: ID!, $reason: String) {
        approveSeller(sellerId: $sellerId, reason: $reason) {
            sellerId
            status
            canPublishListings
        }
    }
`;

export const REJECT_SELLER_MUTATION = /* GraphQL */ `
    mutation RejectSeller($sellerId: ID!, $reason: String!) {
        rejectSeller(sellerId: $sellerId, reason: $reason) {
            sellerId
            status
        }
    }
`;

export const SUSPEND_SELLER_MUTATION = /* GraphQL */ `
    mutation SuspendSeller($sellerId: ID!, $reason: String!) {
        suspendSeller(sellerId: $sellerId, reason: $reason) {
            sellerId
            status
        }
    }
`;

export const REACTIVATE_SELLER_MUTATION = /* GraphQL */ `
    mutation ReactivateSeller($sellerId: ID!, $reason: String) {
        reactivateSeller(sellerId: $sellerId, reason: $reason) {
            sellerId
            status
        }
    }
`;

export const INITIATE_EMAIL_VERIFICATION_MUTATION = /* GraphQL */ `
    mutation InitiateSellerEmailVerification {
        initiateSellerEmailVerification {
            expiresAt
        }
    }
`;

export const INITIATE_PHONE_OTP_MUTATION = /* GraphQL */ `
    mutation InitiateSellerPhoneOtp($phoneNumber: String) {
        initiateSellerPhoneOtp(phoneNumber: $phoneNumber) {
            expiresAt
        }
    }
`;

export const VERIFY_PHONE_OTP_MUTATION = /* GraphQL */ `
    mutation VerifySellerPhoneOtp($otp: String!) {
        verifySellerPhoneOtp(otp: $otp) {
            sellerId
            status
            emailVerified
            phoneVerified
        }
    }
`;

export const SERVICE_ENQUIRIES_QUERY = /* GraphQL */ `
    query ServiceEnquiries($skip: Int, $take: Int) {
        serviceEnquiries(skip: $skip, take: $take) {
            totalItems
            items {
                id
                code
                createdAt
                productId
                productVariantId
                buyerName
                buyerEmail
                buyerPhone
                message
                pricingDisplayModeSnapshot
                indicativePriceSnapshot
                status
                acknowledgedAt
                contactedAt
                convertedAt
                closedAt
                completionReportedAt
                completionSummary
                buyerConfirmedAt
                buyerDisputedAt
                disputeCategory
                disputeReason
                disputeResolvedAt
                disputeResolutionNotes
            }
        }
    }
`;

export const ACKNOWLEDGE_ENQUIRY_MUTATION = /* GraphQL */ `
    mutation AcknowledgeServiceEnquiry($id: ID!, $note: String) {
        acknowledgeServiceEnquiry(id: $id, note: $note) {
            id
            status
            acknowledgedAt
        }
    }
`;

export const MARK_CONTACTED_ENQUIRY_MUTATION = /* GraphQL */ `
    mutation MarkServiceEnquiryContacted($id: ID!, $note: String) {
        markServiceEnquiryContacted(id: $id, note: $note) {
            id
            status
            contactedAt
        }
    }
`;

export const CONVERT_ENQUIRY_MUTATION = /* GraphQL */ `
    mutation ConvertServiceEnquiry($id: ID!, $note: String) {
        convertServiceEnquiry(id: $id, note: $note) {
            id
            status
            convertedAt
        }
    }
`;

export const CLOSE_ENQUIRY_MUTATION = /* GraphQL */ `
    mutation CloseServiceEnquiry($id: ID!, $note: String) {
        closeServiceEnquiry(id: $id, note: $note) {
            id
            status
            closedAt
        }
    }
`;

export const REPORT_POSTPAID_COMPLETION_MUTATION = /* GraphQL */ `
    mutation ReportPostpaidCompletion($enquiryId: ID!, $completionSummary: String) {
        reportPostpaidCompletion(enquiryId: $enquiryId, completionSummary: $completionSummary) {
            id
            status
            completionReportedAt
        }
    }
`;

export const DISPUTED_POSTPAID_ENQUIRIES_QUERY = /* GraphQL */ `
    query DisputedPostpaidEnquiries($skip: Int, $take: Int) {
        disputedPostpaidEnquiries(skip: $skip, take: $take) {
            totalItems
            items {
                id
                code
                createdAt
                sellerId
                channelId
                productId
                buyerName
                buyerEmail
                status
                completionSummary
                buyerDisputedAt
                disputeCategory
                disputeReason
            }
        }
    }
`;

export const RESOLVE_POSTPAID_DISPUTE_MUTATION = /* GraphQL */ `
    mutation ResolvePostpaidCompletionDispute(
        $enquiryId: ID!
        $approveReviewEligibility: Boolean!
        $resolutionNotes: String!
    ) {
        resolvePostpaidCompletionDispute(
            enquiryId: $enquiryId
            approveReviewEligibility: $approveReviewEligibility
            resolutionNotes: $resolutionNotes
        ) {
            id
            status
            disputeResolvedAt
        }
    }
`;
