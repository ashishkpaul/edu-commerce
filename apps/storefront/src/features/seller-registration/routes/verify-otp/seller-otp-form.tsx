'use client';

import { useActionState, useState, useTransition } from 'react';
import { verifySellerOtpAction, resendSellerOtpAction, type VerifyOtpResult } from '../../actions';
import { Link } from '@/platform/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Card, CardContent, CardFooter } from '@/components/ui/card';

interface SellerOtpFormProps {
    hasSession: boolean;
}

export function SellerOtpForm({ hasSession }: SellerOtpFormProps) {
    const [code, setCode] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [resendMessage, setResendMessage] = useState<string | null>(null);
    const [isResending, startResend] = useTransition();

    const [state, formAction, isPending] = useActionState<VerifyOtpResult | undefined, FormData>(
        verifySellerOtpAction,
        undefined,
    );

    const handleResend = () => {
        setResendMessage(null);
        startResend(async () => {
            const result = await resendSellerOtpAction();
            setResendMessage(
                result.success
                    ? 'A new code has been sent to your email.'
                    : result.error,
            );
        });
    };

    if (!hasSession) {
        return (
            <Card>
                <CardContent className="pt-6">
                    <p className="text-sm text-destructive">
                        No active verification session found. Please{' '}
                        <Link href="/become-a-seller" className="underline">
                            start your registration
                        </Link>{' '}
                        again.
                    </p>
                </CardContent>
            </Card>
        );
    }

    const passwordValid =
        password.length >= 8 && /[A-Za-z]/.test(password) && /\d/.test(password);
    const canSubmit = code.length === 6 && passwordValid && password === confirmPassword;

    return (
        <Card>
            <form action={formAction}>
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

                    <div className="space-y-2">
                        <label htmlFor="password" className="text-sm font-medium">
                            Dashboard Password
                        </label>
                        <PasswordInput
                            id="password"
                            name="password"
                            placeholder="At least 8 characters with letters & numbers"
                            autoComplete="new-password"
                            value={password}
                            onChange={e => setPassword(e.target.value)}
                            disabled={isPending}
                        />
                    </div>

                    <div className="space-y-2">
                        <label htmlFor="confirmPassword" className="text-sm font-medium">
                            Confirm Password
                        </label>
                        <PasswordInput
                            id="confirmPassword"
                            name="confirmPassword"
                            placeholder="Re-enter your password"
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={e => setConfirmPassword(e.target.value)}
                            disabled={isPending}
                        />
                    </div>

                    {state && !state.success && (
                        <p className="text-sm text-destructive">{state.error}</p>
                    )}

                    {resendMessage && (
                        <p className="text-sm text-muted-foreground">{resendMessage}</p>
                    )}

                    <Button type="submit" className="w-full" disabled={isPending || !canSubmit}>
                        {isPending ? 'Verifying…' : 'Verify & Activate Account'}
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
