'use server';

import { mutate } from '@/platform/vendure/api';
import { redirect } from '@/platform/i18n/navigation';
import { getLocale } from 'next-intl/server';
import { StartSellerApplicationMutation, VerifySellerApplicationOtpMutation, ResendSellerApplicationOtpMutation } from './graphql';

// ── Start application ─────────────────────────────────────────────────────────

export type StartApplicationResult =
    | { success: true; applicationId: string; otpExpiresAt: string | null }
    | { success: false; error: string };

export async function startSellerApplicationAction(
    _prev: StartApplicationResult | undefined,
    formData: FormData,
): Promise<StartApplicationResult> {
    const businessName = (formData.get('businessName') as string)?.trim();
    const emailAddress = (formData.get('emailAddress') as string)?.trim().toLowerCase();
    const phone = (formData.get('phone') as string)?.trim() || undefined;
    const password = formData.get('password') as string;
    const captchaToken = formData.get('captchaToken') as string;

    if (!businessName || !emailAddress || !password || !captchaToken) {
        return { success: false, error: 'All required fields must be filled in.' };
    }

    try {
        const result = await mutate(StartSellerApplicationMutation, {
            input: { businessName, emailAddress, phone, password, captchaToken },
        });
        const app = result.data.startSellerApplication;
        return { success: true, applicationId: app.applicationId, otpExpiresAt: app.otpExpiresAt };
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : 'Registration failed. Please try again.' };
    }
}

// ── Verify OTP ────────────────────────────────────────────────────────────────

export type VerifyOtpResult =
    | { success: true; channelCode: string }
    | { success: false; error: string };

export async function verifySellerOtpAction(
    _prev: VerifyOtpResult | undefined,
    formData: FormData,
): Promise<VerifyOtpResult> {
    const code = (formData.get('code') as string)?.trim();
    const applicationId = formData.get('applicationId') as string;

    if (!code || !applicationId) {
        return { success: false, error: 'Verification code is required.' };
    }

    try {
        const result = await mutate(VerifySellerApplicationOtpMutation, { code, applicationId });
        const app = result.data.verifySellerApplicationOtp;

        if (app.status === 'PROVISIONED') {
            const locale = await getLocale();
            redirect({ href: '/seller-welcome', locale });
        }

        return { success: false, error: 'Verification failed. Please try again.' };
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : 'Verification failed. Please try again.' };
    }
}

// ── Resend OTP ────────────────────────────────────────────────────────────────

export type ResendOtpResult =
    | { success: true; otpExpiresAt: string | null }
    | { success: false; error: string };

export async function resendSellerOtpAction(applicationId: string): Promise<ResendOtpResult> {
    try {
        const result = await mutate(ResendSellerApplicationOtpMutation, { applicationId });
        return { success: true, otpExpiresAt: result.data.resendSellerApplicationOtp.otpExpiresAt };
    } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : 'Could not resend code. Please wait and try again.' };
    }
}
