import { parse } from 'graphql';
import type { TadaDocumentNode } from 'gql.tada';

export interface StartSellerApplicationResult {
    startSellerApplication: {
        applicationId: string;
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
            status
            otpExpiresAt
            provisionedChannelCode
        }
    }
`) as unknown as TadaDocumentNode<
    StartSellerApplicationResult,
    { input: { businessName: string; emailAddress: string; phone?: string; password: string; captchaToken: string } }
>;

export const VerifySellerApplicationOtpMutation = parse(`
    mutation VerifySellerApplicationOtp($code: String!, $applicationId: ID!) {
        verifySellerApplicationOtp(code: $code, applicationId: $applicationId) {
            applicationId
            status
            otpExpiresAt
            provisionedChannelCode
        }
    }
`) as unknown as TadaDocumentNode<
    VerifySellerApplicationOtpResult,
    { code: string; applicationId: string }
>;

export const ResendSellerApplicationOtpMutation = parse(`
    mutation ResendSellerApplicationOtp($applicationId: ID!) {
        resendSellerApplicationOtp(applicationId: $applicationId) {
            applicationId
            status
            otpExpiresAt
        }
    }
`) as unknown as TadaDocumentNode<
    ResendSellerApplicationOtpResult,
    { applicationId: string }
>;
