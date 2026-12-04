import type {Metadata} from 'next';
import {Suspense} from 'react';
import {Card, CardContent, CardDescription, CardHeader, CardTitle} from '@/components/ui/card';
import {Loader2} from 'lucide-react';
import {VerifySellerEmailContent} from './verify-seller-email-content';

export const metadata: Metadata = {
    title: 'Verify Seller Email',
    description: 'Verify your marketplace seller email address.',
};

export default function VerifySellerEmailPage({
    searchParams,
}: PageProps<'/[locale]/verify-email'>) {
    return (
        <div className="flex min-h-screen items-center justify-center px-4">
            <div className="w-full max-w-md space-y-6">
                <Suspense
                    fallback={
                        <Card>
                            <CardHeader>
                                <CardTitle>Verifying…</CardTitle>
                                <CardDescription>
                                    Please wait while we verify your email address.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="flex justify-center py-4">
                                <Loader2 className="h-10 w-10 animate-spin text-primary" />
                            </CardContent>
                        </Card>
                    }
                >
                    <VerifySellerEmailContent searchParams={searchParams} />
                </Suspense>
            </div>
        </div>
    );
}
