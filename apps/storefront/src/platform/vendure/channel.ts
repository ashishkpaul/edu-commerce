import {cacheLife} from 'next/cache';
import {query} from './api';
import {GetActiveChannelQuery} from './channel-graphql';

/**
 * Fetch the active Channel, cached for one hour. Channel configuration rarely changes and is
 * language-independent, so no locale is required.
 *
 * A failed lookup throws and is never cached: Next.js stores no entry for a function that
 * throws. Returning a fallback here would cache it for an hour, and a storefront built while
 * Vendure was down would serve the wrong currency until the entry expired. For the same
 * reason `next build` stops with this message when Vendure is unreachable or the Channel token
 * matches no Channel, instead of producing a storefront with a guessed currency.
 */
export async function getActiveChannel() {
    'use cache';
    cacheLife('hours');

    try {
        const result = await query(GetActiveChannelQuery);
        return result.data.activeChannel;
    } catch (error) {
        throw new Error(
            'The storefront cannot load its Channel from Vendure. Check that Vendure is running and ' +
                'that VENDURE_SHOP_API_URL and VENDURE_CHANNEL_TOKEN are correct. ' +
                `Cause: ${error instanceof Error ? error.message : String(error)}`,
            {cause: error},
        );
    }
}
