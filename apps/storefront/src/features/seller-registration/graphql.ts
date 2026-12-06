import { parse } from 'graphql';
import type { TadaDocumentNode } from 'gql.tada';

export interface StartSellerApplicationResult {
    startSellerApplication: {
        applicationId: string;
        publicToken: string | null;
        status: string;
        otpExpiresAt: string | null;
        provisionedChannelCode: string | null;
    };
}

export interface VerifySellerApplicationOtpResult {
    verifySellerApplicationOtp: {
        applicationId: string;
        status: string;
        otpExpiresAt: string | null;
        provisionedChannelCode: string | null;
    };
}

export interface ResendSellerApplicationOtpResult {
    resendSellerApplicationOtp: {
        applicationId: string;
        status: string;
        otpExpiresAt: string | null;
    };
}

export const StartSellerApplicationMutation = parse(`
    mutation StartSellerApplication($input: StartSellerApplicationInput!) {
        startSellerApplication(input: $input) {
            applicationId
            publicToken
            status
            otpExpiresAt
            provisionedChannelCode
        }
    }
`) as unknown as TadaDocumentNode<
    StartSellerApplicationResult,
    { input: { businessName: string; emailAddress: string; phone?: string; captchaToken: string } }
>;

export const VerifySellerApplicationOtpMutation = parse(`
    mutation VerifySellerApplicationOtp($code: String!, $publicToken: String!, $password: String!) {
        verifySellerApplicationOtp(code: $code, publicToken: $publicToken, password: $password) {
            applicationId
            status
            otpExpiresAt
            provisionedChannelCode
        }
    }
`) as unknown as TadaDocumentNode<
    VerifySellerApplicationOtpResult,
    { code: string; publicToken: string; password: string }
>;

export const ResendSellerApplicationOtpMutation = parse(`
    mutation ResendSellerApplicationOtp($publicToken: String!) {
        resendSellerApplicationOtp(publicToken: $publicToken) {
            applicationId
            status
            otpExpiresAt
        }
    }
`) as unknown as TadaDocumentNode<
    ResendSellerApplicationOtpResult,
    { publicToken: string }
>;
