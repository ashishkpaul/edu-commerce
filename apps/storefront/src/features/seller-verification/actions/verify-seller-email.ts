'use server';

import {mutate} from '@/platform/vendure/api';
import {VerifySellerEmailTokenMutation} from '../graphql';

export type SellerEmailVerificationResult =
    | {success: true; sellerName: string; status: string}
    | {success: false; error: string};

export async function verifySellerEmailAction(
    token: string,
): Promise<SellerEmailVerificationResult> {
    if (!token) {
        return {success: false, error: 'No verification token was provided.'};
    }

    try {
        const result = await mutate(VerifySellerEmailTokenMutation, {token});
        const readiness = result.data.verifySellerEmailToken;

        return {
            success: true,
            sellerName: readiness.sellerName,
            status: readiness.status,
        };
    } catch (error) {
        const message =
            error instanceof Error ? error.message : 'Verification failed.';
        return {success: false, error: message};
    }
}
