/** The part of a Vendure Channel that decides which currency a shopper can use. */
export interface ChannelCurrencies {
    defaultCurrencyCode: string;
    availableCurrencyCodes: readonly string[];
}

/**
 * The currency to use for a request: the shopper's saved choice when this Channel still offers
 * it, otherwise the Channel's own default. A saved choice can be stale (the Channel dropped that
 * currency, or the cookie comes from another Channel or an older deployment), and sending a
 * currency the Channel does not offer makes Vendure reject the request. There is no
 * hard-coded fallback: the Channel is the only source of a default.
 */
export function resolveCurrencyCode(channel: ChannelCurrencies, savedChoice?: string | null): string {
    if (savedChoice && channel.availableCurrencyCodes.includes(savedChoice)) {
        return savedChoice;
    }
    return channel.defaultCurrencyCode;
}

/** Throws unless the Channel offers the currency. Used before a shopper's choice is saved. */
export function assertCurrencyAvailable(channel: ChannelCurrencies, currencyCode: string): void {
    if (!channel.availableCurrencyCodes.includes(currencyCode)) {
        throw new Error('Invalid currency code');
    }
}
