import { Suspense } from 'react';
import { cookies } from 'next/headers';
import type { Metadata } from 'next';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { SITE_NAME } from '@/config/metadata';
import { Link } from '@/platform/i18n/navigation';
import { SellerOtpForm } from './seller-otp-form';

export const metadata: Metadata = {
    title: `Verify Email — ${SITE_NAME}`,
};

function VerifyOtpSkeleton() {
    return (
        <Card>
            <CardContent className="space-y-4 pt-6">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
            </CardContent>
        </Card>
    );
}

async function VerifyOtpContent() {
    const cookieStore = await cookies();
    const hasSession = Boolean(cookieStore.get('saa9vi_seller_app_token')?.value);
    return <SellerOtpForm hasSession={hasSession} />;
}

export default function VerifyOtpPage() {
    return (
        <div className="flex min-h-[calc(100vh-4rem)] mt-16 items-center justify-center px-4">
            <div className="w-full max-w-md space-y-6">
                <div className="space-y-2 text-center">
                    <h1 className="text-3xl font-bold">Check your email</h1>
                    <p className="text-muted-foreground">
                        Enter the 6-digit verification code we sent and choose your dashboard password.
                    </p>
                </div>
                <Suspense fallback={<VerifyOtpSkeleton />}>
                    <VerifyOtpContent />
                </Suspense>
                <p className="text-xs text-muted-foreground text-center">
                    Wrong email?{' '}
                    <Link href="/become-a-seller" className="underline hover:text-primary">
                        Start over
                    </Link>
                </p>
            </div>
        </div>
    );
}
