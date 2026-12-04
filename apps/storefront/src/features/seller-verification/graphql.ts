import { parse } from 'graphql';
import type {TadaDocumentNode} from 'gql.tada';

/**
 * The marketplace schema extension is not part of the storefront's
 * gql.tada introspection, so this document is built with graphql's
 * `parse` and cast to the expected document shape.
 */
export interface VerifySellerEmailTokenResult {
    verifySellerEmailToken: {
        sellerId: string;
        sellerName: string;
        status: string;
        emailVerified: boolean;
        phoneVerified: boolean;
        canPublishListings: boolean;
        canAcceptPrepaidPayments: boolean;
        canAcceptPostpaidEnquiries: boolean;
    };
}

export const VerifySellerEmailTokenMutation = parse(`
    mutation VerifySellerEmailToken($token: String!) {
        verifySellerEmailToken(token: $token) {
            sellerId
            sellerName
            status
            emailVerified
            phoneVerified
            canPublishListings
            canAcceptPrepaidPayments
            canAcceptPostpaidEnquiries
        }
    }
`) as unknown as TadaDocumentNode<VerifySellerEmailTokenResult, {token: string}>;
