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
            canListPhysicalGoods
            canUseBbb
            approvedAt
            statusReason
            shipFromPostalCode
            shippingConfiguredAt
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
                canListPhysicalGoods
                canUseBbb
                approvedAt
                statusReason
                shipFromPostalCode
                shippingConfiguredAt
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

export const DELETE_SELLER_MUTATION = /* GraphQL */ `
    mutation DeleteMarketplaceSeller($sellerId: ID!, $reason: String!, $confirm: Boolean!) {
        deleteMarketplaceSeller(sellerId: $sellerId, reason: $reason, confirm: $confirm) {
            deleted
            sellerId
            deletedChannelIds
            deletedRoleIds
            deletedAdministratorIds
        }
    }
`;

export const MARKETPLACE_QUOTA_SETTINGS_QUERY = /* GraphQL */ `
    query MarketplaceQuotaSettings($channelId: ID) {
        marketplaceQuotaSettings(channelId: $channelId) {
            channelId
            freeRoomDailyMinutes
            freeRoomMonthlyBudgetMinutes
            maxBbbRoomsPerSeller
            previewCapMinutes
        }
    }
`;

export const UPDATE_MARKETPLACE_QUOTA_SETTINGS_MUTATION = /* GraphQL */ `
    mutation UpdateMarketplaceQuotaSettings($input: UpdateMarketplaceQuotaSettingsInput!) {
        updateMarketplaceQuotaSettings(input: $input) {
            channelId
            freeRoomDailyMinutes
            freeRoomMonthlyBudgetMinutes
            maxBbbRoomsPerSeller
            previewCapMinutes
        }
    }
`;

export const SELLER_CATEGORIES_ADMIN_QUERY = /* GraphQL */ `
    query SellerCategoriesAdmin($includeInactive: Boolean) {
        sellerCategories(includeInactive: $includeInactive) {
            id
            code
            name
            description
            facetIds
            collectionIds
            allowedClassifications
            isActive
            sortOrder
        }
    }
`;

export const CREATE_SELLER_CATEGORY_MUTATION = /* GraphQL */ `
    mutation CreateSellerCategory($input: CreateSellerCategoryInput!) {
        createSellerCategory(input: $input) {
            id
            code
            name
            isActive
        }
    }
`;

export const UPDATE_SELLER_CATEGORY_MUTATION = /* GraphQL */ `
    mutation UpdateSellerCategory($id: ID!, $input: UpdateSellerCategoryInput!) {
        updateSellerCategory(id: $id, input: $input) {
            id
            code
            name
            isActive
        }
    }
`;

export const UPDATE_SELLER_CATEGORIES_MUTATION = /* GraphQL */ `
    mutation UpdateSellerCategories($sellerId: ID!, $categoryCodes: [String!]!) {
        updateSellerCategories(sellerId: $sellerId, categoryCodes: $categoryCodes) {
            sellerId
            status
        }
    }
`;

const PICKUP_PROFILE_FIELDS = `
    id
    sellerId
    channelId
    stockLocationId
    contactName
    contactPhone
    addressLine1
    addressLine2
    landmark
    city
    district
    stateCode
    postalCode
    latitude
    longitude
    coordinateSource
    coordinateAccuracyM
    coordinatesCapturedAt
    hasPickupPoint
    updatedAt
`;

export const MY_SELLER_PICKUP_PROFILE_QUERY = /* GraphQL */ `
    query MySellerPickupProfile {
        mySellerPickupProfile {
            ${PICKUP_PROFILE_FIELDS}
        }
    }
`;

/** Platform operators only (`ManageSellerVerification`). Read-only view of one seller's pickup profile (DEC-097). */
export const SELLER_PICKUP_PROFILE_QUERY = /* GraphQL */ `
    query SellerPickupProfile($sellerId: ID!) {
        sellerPickupProfile(sellerId: $sellerId) {
            ${PICKUP_PROFILE_FIELDS}
        }
    }
`;

/** The seller list for the platform Pickup Profile view: the existing verification queue, without a status filter. */
export const SELLER_PICKUP_DIRECTORY_QUERY = /* GraphQL */ `
    query SellerPickupDirectory {
        sellerVerificationQueue {
            sellerId
            sellerName
            channelCode
            readiness {
                shipFromPostalCode
            }
        }
    }
`;

export const UPSERT_MY_SELLER_PICKUP_PROFILE_MUTATION = /* GraphQL */ `
    mutation UpsertMySellerPickupProfile($input: UpsertSellerPickupProfileInput!) {
        upsertMySellerPickupProfile(input: $input) {
            ${PICKUP_PROFILE_FIELDS}
        }
    }
`;

export const SET_MY_SELLER_PICKUP_COORDINATES_MUTATION = /* GraphQL */ `
    mutation SetMySellerPickupCoordinates($input: SetSellerPickupCoordinatesInput!) {
        setMySellerPickupCoordinates(input: $input) {
            ${PICKUP_PROFILE_FIELDS}
        }
    }
`;

export const RECONCILE_SELLER_CATEGORY_CHANNELS_MUTATION = /* GraphQL */ `
    mutation ReconcileSellerCategoryChannels {
        reconcileSellerCategoryChannels {
            scanned
            synced
            failed
            skipped
        }
    }
`;
