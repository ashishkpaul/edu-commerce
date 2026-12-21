import gql from 'graphql-tag';

const reviewEnums = gql`
    enum ReviewState {
        PENDING
        APPROVED
        REJECTED
        REPORTED
    }

    "How the reviewer's use of the listing was established. The storefront shows verificationLabel, not this code."
    enum ReviewEvidenceKind {
        VERIFIED_PURCHASE
        BUYER_CONFIRMED_POSTPAID
    }

    enum ReviewSortBy {
        NEWEST
        OLDEST
        HIGHEST
        LOWEST
    }
`;

/**
 * Shop API. Reading approved reviews is public; every mutation and the personal queries need a
 * logged-in Customer (ADR-004, DEC-060). The Customer, the Product and the Channel of a new review
 * are never arguments: they are derived on the server from the order line or enquiry.
 */
export const reviewsShopApiSchema = gql`
    ${reviewEnums}

    "Why a purchase or completed enquiry can or cannot be reviewed. Codes are stable; map them to messages."
    enum ReviewEligibilityReason {
        ELIGIBLE
        ALREADY_REVIEWED
        TARGET_NOT_FOUND
        AGGREGATE_ORDER_LINE
        ORDER_NOT_PLACED
        ORDER_CANCELLED
        LINE_CANCELLED
        PAYMENT_NOT_SETTLED
        NOT_DELIVERED
        PARTIALLY_DELIVERED
        DELIVERY_EVIDENCE_INSUFFICIENT
        CLASSIFICATION_NOT_REVIEWABLE
        PRODUCT_NOT_AVAILABLE
        LISTING_CHANNEL_UNRESOLVED
        POSTPAID_WORKFLOW_UNAVAILABLE
        COMPLETION_NOT_REPORTED
        COMPLETION_NOT_CONFIRMED
        COMPLETION_DISPUTED
        NOT_ATTENDED
        ATTENDANCE_TOO_SHORT
        LINE_REFUNDED
        "Submission is closed for now. Shown instead of ELIGIBLE; reading, deleting and reporting reviews still work."
        SUBMISSION_CLOSED
    }

    enum ReviewReportReason {
        SPAM
        ABUSIVE
        OFF_TOPIC
        FAKE
        OTHER
    }

    type ReviewReply {
        body: String!
        repliedAt: DateTime!
    }

    type ProductReview {
        id: ID!
        createdAt: DateTime!
        updatedAt: DateTime!
        productId: ID!
        rating: Int!
        title: String
        body: String
        "A short display name such as \\"Asha K.\\". Taken from the account, never from input."
        authorName: String!
        state: ReviewState!
        evidenceKind: ReviewEvidenceKind!
        "Buyer-facing label. A postpaid review never reads \\"Verified Purchase\\"."
        verificationLabel: String!
        "The seller's single public reply, if any."
        reply: ReviewReply
    }

    type ProductReviewList {
        items: [ProductReview!]!
        totalItems: Int!
    }

    type ReviewRatingBucket {
        rating: Int!
        count: Int!
    }

    "Computed from approved reviews only, so a pending review never changes a listing."
    type ReviewSummary {
        reviewCount: Int!
        averageRating: Float
        ratingDistribution: [ReviewRatingBucket!]!
    }

    "One order line or completed enquiry of the active Customer for a Product, with its verdict."
    type ReviewTarget {
        orderLineId: ID
        enquiryId: ID
        eligible: Boolean!
        reasonCode: ReviewEligibilityReason!
        evidenceKind: ReviewEvidenceKind
        verificationLabel: String
        existingReviewId: ID
    }

    input ProductReviewListOptions {
        skip: Int
        take: Int
        sortBy: ReviewSortBy
    }

    input MyProductReviewListOptions {
        skip: Int
        take: Int
    }

    "Provide exactly one of orderLineId and enquiryId."
    input SubmitProductReviewInput {
        orderLineId: ID
        enquiryId: ID
        rating: Int!
        title: String
        body: String
    }

    input UpdateProductReviewInput {
        rating: Int
        title: String
        body: String
    }

    extend type Product {
        reviewSummary: ReviewSummary!
    }

    extend type Query {
        "Approved reviews of a Product in this Channel. Public."
        productReviews(productId: ID!, options: ProductReviewListOptions): ProductReviewList!
        "The active Customer's own reviews in every state."
        myProductReviews(options: MyProductReviewListOptions): ProductReviewList!
        "Which of the active Customer's purchases or completed enquiries for this Product can be reviewed, and why not if not."
        reviewEligibility(productId: ID!): [ReviewTarget!]!
    }

    extend type Mutation {
        "Publishes a review for an eligible order line or completed enquiry. It starts pending moderation. Refused with error code REVIEW_SUBMISSION_CLOSED while submission is closed."
        submitProductReview(input: SubmitProductReviewInput!): ProductReview!
        "Edits the Customer's own pending or approved review. It goes back to pending moderation. Refused with error code REVIEW_SUBMISSION_CLOSED while submission is closed."
        updateProductReview(id: ID!, input: UpdateProductReviewInput!): ProductReview!
        "Deletes the Customer's own review. Deleting one that does not exist is not an error."
        deleteProductReview(id: ID!): Boolean!
        "Reports a review. Reporting the same review twice is not an error."
        reportProductReview(id: ID!, reason: ReviewReportReason!): Boolean!
    }
`;

/** Admin API. Scoped to the active Channel: a seller Role sees its own Channel, the operator sees all. */
export const reviewsAdminApiSchema = gql`
    ${reviewEnums}

    type ReviewReply {
        body: String!
        repliedAt: DateTime!
    }

    type ProductReview {
        id: ID!
        createdAt: DateTime!
        updatedAt: DateTime!
        channelId: ID!
        productId: ID!
        product: Product
        orderLineId: ID
        enquiryId: ID
        rating: Int!
        title: String
        body: String
        authorName: String!
        state: ReviewState!
        evidenceKind: ReviewEvidenceKind!
        verificationLabel: String!
        reply: ReviewReply
        "Buyer reports still waiting for a decision."
        openReportCount: Int!
        moderatedAt: DateTime
        "True once the marketplace operator decided; a seller Role can then no longer change the state."
        platformDecisionLocked: Boolean!
    }

    type ProductReviewList {
        items: [ProductReview!]!
        totalItems: Int!
    }

    type ReviewAuditEntry {
        id: ID!
        createdAt: DateTime!
        action: String!
        actorType: String!
        actorId: ID
        fromState: ReviewState
        toState: ReviewState
        note: String
    }

    input AdminProductReviewListOptions {
        skip: Int
        take: Int
        state: ReviewState
        productId: ID
        sortBy: ReviewSortBy
    }

    extend type Query {
        productReviews(options: AdminProductReviewListOptions): ProductReviewList!
        productReview(id: ID!): ProductReview
        productReviewHistory(id: ID!): [ReviewAuditEntry!]!
    }

    extend type Mutation {
        approveProductReview(id: ID!, note: String): ProductReview!
        "A reason is required. It is internal and never shown to the buyer."
        rejectProductReview(id: ID!, note: String!): ProductReview!
        "Sets, changes or (with empty text) removes the single public reply. Only an approved review can get one."
        setProductReviewReply(id: ID!, body: String): ProductReview!
    }
`;
