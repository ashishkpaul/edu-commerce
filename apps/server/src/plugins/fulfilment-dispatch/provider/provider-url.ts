export interface ProviderUrlRules {
    /** Allows plain `http:` (development and tests only). Set by the caller, never read from the environment here. */
    allowInsecure: boolean;
}

/**
 * Checks and normalises a provider base URL. Returns the URL without a trailing slash, or an error message that
 * never repeats the input. HTTPS only unless the caller allows plain HTTP, no credentials, query string or
 * fragment in the URL (the signing secret has its own setting).
 */
export function normaliseProviderBaseUrl(input: string, rules: ProviderUrlRules): { url: string } | { error: string } {
    const value = (input ?? '').trim();
    if (!value || value.length > 500) return { error: 'The provider URL is required and must be at most 500 characters.' };
    let parsed: URL;
    try {
        parsed = new URL(value);
    } catch {
        return { error: 'The provider URL is not a valid URL.' };
    }
    if (parsed.protocol !== 'https:' && !(rules.allowInsecure && parsed.protocol === 'http:')) {
        return { error: 'The provider URL must use https.' };
    }
    if (parsed.username || parsed.password) return { error: 'The provider URL must not contain a user name or password.' };
    if (parsed.search || parsed.hash) return { error: 'The provider URL must not contain a query string or a fragment.' };
    if (!parsed.hostname) return { error: 'The provider URL needs a host name.' };
    return { url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') };
}
