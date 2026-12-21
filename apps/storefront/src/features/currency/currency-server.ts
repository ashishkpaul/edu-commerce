import {getCurrencyCookie} from './currency';
import {resolveCurrencyCode} from './resolve-currency';
import {getActiveChannel} from '@/platform/vendure/channel';

/**
 * Get the active currency code for the current request: the currency cookie when the active
 * Channel offers that currency, otherwise the Channel's default currency. Throws when the
 * Channel cannot be loaded; it never guesses a currency.
 *
 * Safe inside 'use cache: private' (cookies are part of the per-user cache key).
 * NOT safe inside public 'use cache' — pass currency as a parameter instead.
 */
export async function getActiveCurrencyCode(): Promise<string> {
    const [cookieValue, channel] = await Promise.all([getCurrencyCookie(), getActiveChannel()]);
    return resolveCurrencyCode(channel, cookieValue);
}
