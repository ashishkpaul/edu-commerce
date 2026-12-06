import type { Metadata } from 'next';
import { SITE_NAME } from '@/config/metadata';
import { SellerRegistrationForm } from './seller-registration-form';

export const metadata: Metadata = {
    title: `Become a Seller — ${SITE_NAME}`,
    description: 'Register your business and start selling on the marketplace.',
};

export default function BecomeASellerPage() {
    return (
        <div className="flex min-h-[calc(100vh-4rem)] mt-16">
            {/* Branded panel */}
            <div className="hidden lg:flex lg:w-1/2 bg-gradient-to-br from-primary to-primary/70 items-center justify-center p-12 rounded-br-3xl">
                <div className="max-w-md text-primary-foreground space-y-6">
                    <h2 className="text-4xl font-bold tracking-tight">Sell on {SITE_NAME}</h2>
                    <p className="text-xl text-primary-foreground/80 leading-relaxed">
                        Reach thousands of customers. Zero commission. Free to join.
                    </p>
                    <div className="flex gap-8 pt-4">
                        <div>
                            <p className="text-3xl font-bold">Free</p>
                            <p className="text-sm text-primary-foreground/70">To register</p>
                        </div>
                        <div>
                            <p className="text-3xl font-bold">0%</p>
                            <p className="text-sm text-primary-foreground/70">Commission</p>
                        </div>
                        <div>
                            <p className="text-3xl font-bold">Fast</p>
                            <p className="text-sm text-primary-foreground/70">Setup</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Form panel */}
            <div className="flex w-full lg:w-1/2 items-center justify-center px-4 py-12">
                <div className="w-full max-w-md space-y-6">
                    <div className="space-y-2 text-center">
                        <p className="text-sm font-medium text-primary tracking-wider uppercase lg:hidden">
                            {SITE_NAME}
                        </p>
                        <h1 className="text-3xl font-bold">Create Seller Account</h1>
                        <p className="text-muted-foreground">
                            Enter your business details to get started. We'll send a verification code to your email.
                        </p>
                    </div>
                    <SellerRegistrationForm />
                </div>
            </div>
        </div>
    );
}
