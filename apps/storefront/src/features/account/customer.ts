import {cache} from 'react';
import {readFragment} from '@/platform/vendure/graphql';
import {getAuthToken} from '@/platform/vendure/auth-token';
import {query} from '@/platform/vendure/api';
import {ActiveCustomerFragment, GetActiveCustomerQuery} from './graphql';

export const getActiveCustomer = cache(async () => {
    const token = await getAuthToken();
    if (!token) {
        return null;
    }
    try {
        const result = await query(GetActiveCustomerQuery, undefined, {token});
        return readFragment(ActiveCustomerFragment, result.data.activeCustomer);
    } catch {
        return null;
    }
});

/**
 * Customer lookup for pages that must tell "not signed in" apart from "the lookup failed" (checkout and order
 * confirmation). Returns `null` only when there is no auth token or Vendure answers that no customer is signed
 * in (an invalid or expired session is answered that way, without an error). Any transport, HTTP or GraphQL
 * failure is rethrown, so an API outage or a broken query surfaces as an error instead of being mistaken for a
 * guest and redirected to sign-in. `getActiveCustomer` above stays lenient for display-only callers.
 */
export const getActiveCustomerOrThrow = cache(async () => {
    const token = await getAuthToken();
    if (!token) {
        return null;
    }
    const result = await query(GetActiveCustomerQuery, undefined, {token});
    return readFragment(ActiveCustomerFragment, result.data.activeCustomer);
});
