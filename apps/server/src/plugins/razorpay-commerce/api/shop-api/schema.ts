import gql from 'graphql-tag';

export const razorpayShopApiSchema = gql`
    enum RazorpayPaymentPurpose {
        MARKETPLACE_AGGREGATE
        SELLER_DIRECT
    }

    enum RazorpayMode {
        test
        live
    }

    type RazorpayGatewayOrderPayload {
        razorpayOrderId: String!
        orderCode: String!
        amountMinorUnits: Int!
        currencyCode: String!
        keyId: String!
        paymentPurpose: RazorpayPaymentPurpose!
        mode: RazorpayMode!
    }

    input VerifyRazorpayPaymentInput {
        orderCode: String!
        razorpayOrderId: String!
        razorpayPaymentId: String!
        razorpaySignature: String!
    }

    type VerifyRazorpayPaymentResult {
        success: Boolean!
        orderCode: String!
        orderState: String!
        transactionId: String
        message: String
    }

    extend type Mutation {
        createRazorpayGatewayOrder(
            orderCode: String
            idempotencyKey: String
        ): RazorpayGatewayOrderPayload!

        verifyRazorpayPayment(
            input: VerifyRazorpayPaymentInput!
        ): VerifyRazorpayPaymentResult!
    }
`;
