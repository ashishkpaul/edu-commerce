'use server';

import {mutate} from '@/platform/vendure/api';
import {VerifyCustomerAccountMutation} from '@/features/authentication/graphql';
import {setAuthToken} from '@/platform/vendure/auth-token';
import {getTranslations} from 'next-intl/server';

export async function verifyAccountAction(token: string, password?: string) {
    const t = await getTranslations('Errors');

    if (!token) {
        return {error: t('verificationTokenRequired')};
    }

    try {
        // useAuthToken sends the guest session token, so Vendure merges the guest cart into the verified buyer
        // (without it the cart stays stranded in the guest session; proved by registration-cart.e2e.spec.ts R1/R2).
        const result = await mutate(VerifyCustomerAccountMutation, {
            token,
            password: password || undefined,
        }, {useAuthToken: true});

        const verifyResult = result.data.verifyCustomerAccount;

        if (verifyResult.__typename !== 'CurrentUser') {
            return {error: verifyResult.message};
        }

        // Store the token in a cookie if returned
        if (result.token) {
            await setAuthToken(result.token);
        }

        return {success: true};
    } catch {
        return {error: t('unexpectedError')};
    }
}
