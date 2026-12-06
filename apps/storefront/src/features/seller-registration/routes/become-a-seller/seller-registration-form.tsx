'use client';

import { useActionState, useRef, useState, useTransition } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useRouter } from '@/platform/i18n/navigation';
import { startSellerApplicationAction, type StartApplicationResult } from '../../actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from '@/components/ui/form';
import { Link } from '@/platform/i18n/navigation';

const schema = z.object({
    businessName: z.string().min(2, 'Business name must be at least 2 characters'),
    emailAddress: z.string().email('Please enter a valid email address'),
    phone: z.string().optional(),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string(),
}).refine(d => d.password === d.confirmPassword, {
    message: "Passwords don't match",
    path: ['confirmPassword'],
});

type FormData = z.infer<typeof schema>;

declare global {
    interface Window {
        grecaptcha?: {
            execute: (siteKey: string, options: { action: string }) => Promise<string>;
            ready: (cb: () => void) => void;
        };
    }
}

export function SellerRegistrationForm() {
    const router = useRouter();
    const [isPending, startTransition] = useTransition();
    const [serverError, setServerError] = useState<string | null>(null);
    const recaptchaSiteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY ?? '';

    const form = useForm<FormData>({
        resolver: zodResolver(schema),
        defaultValues: {
            businessName: '',
            emailAddress: '',
            phone: '',
            password: '',
            confirmPassword: '',
        },
    });

    const onSubmit = (data: FormData) => {
        setServerError(null);
        startTransition(async () => {
            // Obtain reCAPTCHA v3 token before submitting
            let captchaToken = '';
            try {
                await new Promise<void>(resolve =>
                    window.grecaptcha?.ready(resolve) ?? resolve(),
                );
                captchaToken = recaptchaSiteKey
                    ? (await window.grecaptcha?.execute(recaptchaSiteKey, { action: 'seller_register' })) ?? ''
                    : 'dev-bypass';
            } catch {
                setServerError('Could not complete security check. Please refresh and try again.');
                return;
            }

            const formData = new FormData();
            formData.append('businessName', data.businessName);
            formData.append('emailAddress', data.emailAddress);
            if (data.phone) formData.append('phone', data.phone);
            formData.append('password', data.password);
            formData.append('captchaToken', captchaToken);

            const result = await startSellerApplicationAction(undefined, formData);
            if (!result.success) {
                setServerError(result.error);
                return;
            }

            // Navigate to OTP verification, carrying applicationId in query string
            router.push(`/verify-otp?applicationId=${result.applicationId}`);
        });
    };

    return (
        <>
            {/* Load reCAPTCHA v3 script */}
            {recaptchaSiteKey && (
                // eslint-disable-next-line @next/next/no-sync-scripts
                <script
                    src={`https://www.google.com/recaptcha/api.js?render=${recaptchaSiteKey}`}
                />
            )}

            <Card>
                <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)}>
                        <CardContent className="space-y-4 pt-6">
                            <FormField
                                control={form.control}
                                name="businessName"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Business Name</FormLabel>
                                        <FormControl>
                                            <Input placeholder="Acme Services" disabled={isPending} {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="emailAddress"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Email Address</FormLabel>
                                        <FormControl>
                                            <Input type="email" placeholder="you@example.com" disabled={isPending} {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="phone"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Phone (Optional)</FormLabel>
                                        <FormControl>
                                            <Input type="tel" placeholder="+91 98765 43210" disabled={isPending} {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="password"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Password</FormLabel>
                                        <FormControl>
                                            <PasswordInput placeholder="••••••••" disabled={isPending} {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            <FormField
                                control={form.control}
                                name="confirmPassword"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>Confirm Password</FormLabel>
                                        <FormControl>
                                            <PasswordInput placeholder="••••••••" disabled={isPending} {...field} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />

                            {serverError && (
                                <p className="text-sm text-destructive">{serverError}</p>
                            )}

                            <Button type="submit" className="w-full" disabled={isPending}>
                                {isPending ? 'Sending code…' : 'Continue'}
                            </Button>
                        </CardContent>

                        <CardFooter className="flex flex-col space-y-3 mt-2">
                            <p className="text-xs text-muted-foreground text-center">
                                Already have a seller account?{' '}
                                <Link href="/sign-in" className="underline hover:text-primary">
                                    Sign in
                                </Link>
                            </p>
                            <p className="text-xs text-muted-foreground text-center">
                                Looking to shop instead?{' '}
                                <Link href="/register" className="underline hover:text-primary">
                                    Create a buyer account
                                </Link>
                            </p>
                        </CardFooter>
                    </form>
                </Form>
            </Card>
        </>
    );
}
