import type { Metadata } from 'next';
import { CheckCircle } from 'lucide-react';
import { SITE_NAME } from '@/config/metadata';
import { Link } from '@/platform/i18n/navigation';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = {
    title: `Welcome, Seller — ${SITE_NAME}`,
};

export default function SellerWelcomePage() {
    return (
        <div className="flex min-h-[calc(100vh-4rem)] mt-16 items-center justify-center px-4">
            <div className="w-full max-w-md space-y-6 text-center">
                <CheckCircle className="h-16 w-16 text-green-600 mx-auto" />
                <h1 className="text-3xl font-bold">You're in!</h1>
                <p className="text-muted-foreground">
                    Your seller account is active. Sign in to the seller dashboard to set up your store.
                </p>
                <Button render={<Link href="/sign-in" />} nativeButton={false} className="w-full">
                    Sign in to Dashboard
                </Button>
                <p className="text-sm text-muted-foreground">
                    Use the email and password you registered with.
                </p>
            </div>
        </div>
    );
}
