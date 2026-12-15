const REVIEW_FIELDS = /* GraphQL */ `
    id
    createdAt
    channelId
    productId
    product {
        name
    }
    orderLineId
    enquiryId
    rating
    title
    body
    authorName
    state
    verificationLabel
    openReportCount
    platformDecisionLocked
    reply {
        body
        repliedAt
    }
`;

export const PRODUCT_REVIEWS_QUERY = /* GraphQL */ `
    query ProductReviews($skip: Int, $take: Int, $state: ReviewState, $sortBy: ReviewSortBy) {
        productReviews(options: { skip: $skip, take: $take, state: $state, sortBy: $sortBy }) {
            totalItems
            items {
                ${REVIEW_FIELDS}
            }
        }
    }
`;

export const APPROVE_PRODUCT_REVIEW_MUTATION = /* GraphQL */ `
    mutation ApproveProductReview($id: ID!, $note: String) {
        approveProductReview(id: $id, note: $note) {
            id
            state
        }
    }
`;

export const REJECT_PRODUCT_REVIEW_MUTATION = /* GraphQL */ `
    mutation RejectProductReview($id: ID!, $note: String!) {
        rejectProductReview(id: $id, note: $note) {
            id
            state
        }
    }
`;

export const SET_PRODUCT_REVIEW_REPLY_MUTATION = /* GraphQL */ `
    mutation SetProductReviewReply($id: ID!, $body: String) {
        setProductReviewReply(id: $id, body: $body) {
            id
            reply {
                body
                repliedAt
            }
        }
    }
`;
