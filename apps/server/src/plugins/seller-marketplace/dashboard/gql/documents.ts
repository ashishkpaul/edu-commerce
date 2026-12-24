import { graphql } from '@/gql';

/**
 * Typed documents for the native list and detail pages. Vendure's `ListPage` and its data table need a typed
 * document (gql.tada) so they can build the `options` argument (page, sort, filter) and read the rows. The
 * mutations stay as the string operations in `operations.ts`.
 *
 * Both list queries return a `ServiceEnquiryList`, which implements `PaginatedList`, so Vendure generates the
 * `options` argument for them (DEC-098). The server applies the options on top of the Channel scope.
 */

export const serviceEnquiryListDocument = graphql(`
    query MarketplaceServiceEnquiryList($options: ServiceEnquiryListOptions) {
        serviceEnquiries(options: $options) {
            items {
                id
                createdAt
                code
                buyerName
                buyerEmail
                buyerPhone
                pricingDisplayModeSnapshot
                indicativePriceSnapshot
                status
            }
            totalItems
        }
    }
`);

export const serviceEnquiryDetailDocument = graphql(`
    query MarketplaceServiceEnquiryDetail($id: ID!) {
        serviceEnquiry(id: $id) {
            id
            createdAt
            updatedAt
            code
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
        serviceEnquiryAudits(enquiryId: $id) {
            id
            createdAt
            actorType
            previousStatus
            newStatus
            note
        }
    }
`);

export const disputedEnquiryListDocument = graphql(`
    query MarketplaceDisputedEnquiryList($options: ServiceEnquiryListOptions) {
        disputedPostpaidEnquiries(options: $options) {
            items {
                id
                createdAt
                code
                buyerName
                buyerEmail
                channelId
                status
                disputeCategory
                buyerDisputedAt
            }
            totalItems
        }
    }
`);

export const disputedEnquiryDetailDocument = graphql(`
    query MarketplaceDisputedEnquiryDetail($options: ServiceEnquiryListOptions) {
        disputedPostpaidEnquiries(options: $options) {
            items {
                id
                createdAt
                code
                sellerId
                channelId
                buyerName
                buyerEmail
                status
                completionSummary
                buyerDisputedAt
                disputeCategory
                disputeReason
            }
            totalItems
        }
    }
`);
