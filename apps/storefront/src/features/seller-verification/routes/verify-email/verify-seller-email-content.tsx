'use client';

import {use, useEffect, useRef, useState} from 'react';
import {CheckCircle, Loader2, XCircle} from 'lucide-react';
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Link} from '@/platform/i18n/navigation';
import {verifySellerEmailAction, type SellerEmailVerificationResult} from '../../actions/verify-seller-email';

interface VerifySellerEmailContentProps {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export function VerifySellerEmailContent({searchParams}: VerifySellerEmailContentProps) {
    const params = use(searchParams);
    const tokenParam = params.token;
    const token = Array.isArray(tokenParam) ? tokenParam[0] : tokenParam;

    // Single-use guard: each token is attempted exactly once.
    const requests = useRef(new Map<string, Promise<SellerEmailVerificationResult>>());
    const [settled, setSettled] = useState<SellerEmailVerificationResult | null>(null);

    useEffect(() => {
        if (!token) return;

        let request = requests.current.get(token);
        if (!request) {
            request = verifySellerEmailAction(token).catch(
                (): SellerEmailVerificationResult => ({
                    success: false,
                    error: 'An unexpected error occurred.',
                }),
            );
            requests.current.set(token, request);
        }

        let active = true;
        request.then(result => {
            if (active) setSettled(result);
        });
        return () => {
            active = false;
        };
    }, [token]);

    if (!token) {
        return (
            <Card className="max-w-md mx-auto">
                <CardHeader>
                    <CardTitle>Invalid Verification Link</CardTitle>
                    <CardDescription>
                        This link is missing a verification token.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <p className="text-sm text-muted-foreground mb-4">
                        Check your email for the original verification link, or contact support.
                    </p>
                    <Button render={<Link href="/" />} nativeButton={false}>
                        Go Home
                    </Button>
                </CardContent>
            </Card>
        );
    }

    if (!settled) {
        return (
            <Card className="max-w-md mx-auto">
                <CardHeader>
                    <CardTitle>Verifying…</CardTitle>
                    <CardDescription>Please wait while we verify your email address.</CardDescription>
                </CardHeader>
                <CardContent className="flex justify-center py-4">
                    <Loader2 className="h-10 w-10 animate-spin text-primary" />
                </CardContent>
            </Card>
        );
    }

    if (settled.success) {
        return (
            <Card className="max-w-md mx-auto">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                        <CheckCircle className="h-6 w-6 text-green-600" />
                        Email Verified
                    </CardTitle>
                    <CardDescription>
                        Welcome, {settled.sellerName}!
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <p className="text-sm text-muted-foreground mb-4">
                        Your email address has been verified. Your account is now{' '}
                        <strong>{settled.status.toLowerCase().replace(/_/g, ' ')}</strong>.
                        {settled.status === 'PENDING_REVIEW' &&
                            ' Our team will review your application shortly.'}
                    </p>
                    <Button render={<Link href="/sign-in" />} nativeButton={false}>
                        Sign In
                    </Button>
                </CardContent>
            </Card>
        );
    }

    return (
        <Card className="max-w-md mx-auto">
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <XCircle className="h-6 w-6 text-destructive" />
                    Verification Failed
                </CardTitle>
                <CardDescription>
                    {settled.error}
                </CardDescription>
            </CardHeader>
            <CardContent>
                <p className="text-sm text-muted-foreground mb-4">
                    The link may have expired or already been used. Contact support if the problem
                    continues.
                </p>
                <Button render={<Link href="/" />} nativeButton={false}>
                    Go Home
                </Button>
            </CardContent>
        </Card>
    );
}
