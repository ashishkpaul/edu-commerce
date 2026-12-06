'use server';

import { cookies, headers } from 'next/headers';
import { getLocale } from 'next-intl/server';
import { mutate } from '@/platform/vendure/api';
import { redirect } from '@/platform/i18n/navigation';
import {
    ResendSellerApplicationOtpMutation,
    StartSellerApplicationMutation,
    VerifySellerApplicationOtpMutation,
} from './graphql';

const SELLER_APP_COOKIE = 'saa9vi_seller_app_token';
const SELLER_APP_COOKIE_MAX_AGE = 60 * 30; // 30 minutes

async function isHttpsRequest(): Promise<boolean> {
    try {
        const hdrs = await headers();
        const proto = hdrs.get('x-forwarded-proto');
        if (proto) return proto.split(',')[0]?.trim() === 'https';
    } catch {
        // Fallback below
    }
    return process.env.NODE_ENV === 'production';
}

function toSafeUserError(err: unknown, fallback: string): string {
    if (!(err instanceof Error)) return fallback;
    const msg = err.message.trim();
    if (
        !msg ||
        msg.includes('HTTP error!') ||
        msg.includes('RECAPTCHA_SECRET_KEY') ||
        msg.includes('COOKIE_SECRET') ||
        msg.includes('SQL') ||
        msg.includes('ECONNREFUSED')
    ) {
        return fallback;
    }
    return msg;
}

// ── Start application ─────────────────────────────────────────────────────────

export type StartApplicationResult =
    | { success: true; otpExpiresAt: string | null }
    | { success: false; error: string };

export async function startSellerApplicationAction(
    _prev: StartApplicationResult | undefined,
    formData: FormData,
): Promise<StartApplicationResult> {
    const businessName = (formData.get('businessName') as string)?.trim();
    const emailAddress = (formData.get('emailAddress') as string)?.trim().toLowerCase();
    const phone = (formData.get('phone') as string)?.trim() || undefined;
    const captchaToken = formData.get('captchaToken') as string;

    if (!businessName || !emailAddress || !captchaToken) {
        return { success: false, error: 'All required fields must be filled in.' };
    }

    try {
        const result = await mutate(StartSellerApplicationMutation, {
            input: { businessName, emailAddress, phone, captchaToken },
        });
        const app = result.data.startSellerApplication;
        if (!app.publicToken) {
            return { success: false, error: 'Could not start verification session. Please try again.' };
        }

        const cookieStore = await cookies();
        const secure = await isHttpsRequest();
        cookieStore.set(SELLER_APP_COOKIE, app.publicToken, {
            httpOnly: true,
            sameSite: 'lax',
            secure,
            path: '/',
            maxAge: SELLER_APP_COOKIE_MAX_AGE,
        });

        return { success: true, otpExpiresAt: app.otpExpiresAt };
    } catch (err) {
        return {
            success: false,
            error: toSafeUserError(err, 'Registration failed. Please try again.'),
        };
    }
}

// ── Verify OTP + Set Password ─────────────────────────────────────────────────

export type VerifyOtpResult =
    | { success: true; channelCode: string }
    | { success: false; error: string };

export async function verifySellerOtpAction(
    _prev: VerifyOtpResult | undefined,
    formData: FormData,
): Promise<VerifyOtpResult> {
    const code = (formData.get('code') as string)?.trim();
    const password = (formData.get('password') as string) ?? '';
    const confirmPassword = (formData.get('confirmPassword') as string) ?? '';

    const cookieStore = await cookies();
    const publicToken = cookieStore.get(SELLER_APP_COOKIE)?.value?.trim();

    if (!publicToken) {
        return {
            success: false,
            error: 'Your verification session has expired. Please start registration again.',
        };
    }
    if (!code || code.length !== 6) {
        return { success: false, error: 'A 6-digit verification code is required.' };
    }
    if (!password || password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        return {
            success: false,
            error: 'Password must be at least 8 characters and include a letter and a number.',
        };
    }
    if (password !== confirmPassword) {
        return { success: false, error: "Passwords don't match." };
    }

    try {
        const result = await mutate(VerifySellerApplicationOtpMutation, {
            code,
            publicToken,
            password,
        });
        const app = result.data.verifySellerApplicationOtp;

        if (app.status === 'PROVISIONED') {
            cookieStore.delete(SELLER_APP_COOKIE);
            const locale = await getLocale();
            redirect({ href: '/seller-welcome', locale });
        }

        return { success: false, error: 'Verification failed. Please try again.' };
    } catch (err) {
        // Re-throw Next.js redirect sentinel errors
        if (
            typeof err === 'object' &&
            err !== null &&
            'digest' in err &&
            String((err as { digest?: unknown }).digest).startsWith('NEXT_REDIRECT')
        ) {
            throw err;
        }
        return {
            success: false,
            error: toSafeUserError(err, 'Verification failed. Please try again.'),
        };
    }
}

// ── Resend OTP ────────────────────────────────────────────────────────────────

export type ResendOtpResult =
    | { success: true; otpExpiresAt: string | null }
    | { success: false; error: string };

export async function resendSellerOtpAction(): Promise<ResendOtpResult> {
    const cookieStore = await cookies();
    const publicToken = cookieStore.get(SELLER_APP_COOKIE)?.value?.trim();
    if (!publicToken) {
        return {
            success: false,
            error: 'Your verification session has expired. Please start registration again.',
        };
    }

    try {
        const result = await mutate(ResendSellerApplicationOtpMutation, { publicToken });
        return { success: true, otpExpiresAt: result.data.resendSellerApplicationOtp.otpExpiresAt };
    } catch (err) {
        return {
            success: false,
            error: toSafeUserError(err, 'Could not resend code. Please wait and try again.'),
        };
    }
}
