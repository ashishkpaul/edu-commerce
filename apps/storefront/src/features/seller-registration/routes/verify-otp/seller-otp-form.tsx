'use client';

import { useActionState, useState, useTransition } from 'react';
import { useSearchParams } from 'next/navigation';
import { verifySellerOtpAction, resendSellerOtpAction, type VerifyOtpResult } from '../../actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardFooter } from '@/components/ui/card';

export function SellerOtpForm() {
    const searchParams = useSearchParams();
    const applicationId = searchParams.get('applicationId') ?? '';

    const [code, setCode] = useState('');
    const [resendMessage, setResendMessage] = useState<string | null>(null);
    const [isResending, startResend] = useTransition();

    const [state, formAction, isPending] = useActionState<VerifyOtpResult | undefined, FormData>(
        verifySellerOtpAction,
        undefined,
    );

    const handleResend = () => {
        setResendMessage(null);
        startResend(async () => {
            const result = await resendSellerOtpAction(applicationId);
            setResendMessage(
                result.success
                    ? 'A new code has been sent to your email.'
                    : result.error,
            );
        });
    };

    if (!applicationId) {
        return (
            <Card>
                <CardContent className="pt-6">
                    <p className="text-sm text-destructive">
                        No application ID found. Please{' '}
                        <a href="/become-a-seller" className="underline">start your registration</a> again.
                    </p>
                </CardContent>
            </Card>
        );
    }

    return (
        <Card>
            <form action={formAction}>
                <input type="hidden" name="applicationId" value={applicationId} />
                <CardContent className="space-y-4 pt-6">
                    <p className="text-sm text-muted-foreground">
                        Enter the 6-digit code we sent to your email address. The code expires in 10 minutes.
                    </p>

                    <div className="space-y-2">
                        <label htmlFor="code" className="text-sm font-medium">
                            Verification Code
                        </label>
                        <Input
                            id="code"
                            name="code"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]{6}"
                            maxLength={6}
                            placeholder="123456"
                            autoComplete="one-time-code"
                            value={code}
                            onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            disabled={isPending}
                            className="text-center text-2xl tracking-widest"
                        />
                    </div>

                    {state && !state.success && (
                        <p className="text-sm text-destructive">{state.error}</p>
                    )}

                    {resendMessage && (
                        <p className="text-sm text-muted-foreground">{resendMessage}</p>
                    )}

                    <Button type="submit" className="w-full" disabled={isPending || code.length !== 6}>
                        {isPending ? 'Verifying…' : 'Verify Email'}
                    </Button>
                </CardContent>

                <CardFooter>
                    <p className="text-sm text-muted-foreground text-center w-full">
                        Didn't receive a code?{' '}
                        <button
                            type="button"
                            onClick={handleResend}
                            disabled={isResending}
                            className="underline hover:text-primary disabled:opacity-50"
                        >
                            {isResending ? 'Sending…' : 'Resend code'}
                        </button>
                    </p>
                </CardFooter>
            </form>
        </Card>
    );
}
