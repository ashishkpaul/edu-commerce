import { Suspense } from 'react';
import type { Metadata } from 'next';
import { SITE_NAME } from '@/config/metadata';
import { SellerOtpForm } from './seller-otp-form';

export const metadata: Metadata = {
    title: `Verify Email — ${SITE_NAME}`,
};

export default function VerifyOtpPage() {
    return (
        <div className="flex min-h-[calc(100vh-4rem)] mt-16 items-center justify-center px-4">
            <div className="w-full max-w-md space-y-6">
                <div className="space-y-2 text-center">
                    <h1 className="text-3xl font-bold">Check your email</h1>
                    <p className="text-muted-foreground">
                        We've sent a 6-digit verification code to your email address.
                    </p>
                </div>
                <Suspense>
                    <SellerOtpForm />
                </Suspense>
                <p className="text-xs text-muted-foreground text-center">
                    Wrong email?{' '}
                    <a href="/become-a-seller" className="underline hover:text-primary">
                        Start over
                    </a>
                </p>
            </div>
        </div>
    );
}
