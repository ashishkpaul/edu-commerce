export interface BbbServerUrlRules {
    allowInsecure: boolean;
}

/**
 * Checks and normalises a BBB API base URL typed in by the portal operator. Returns the URL without a
 * trailing slash, or an error message. HTTPS only unless development allows plain HTTP, no credentials in
 * the URL (the secret has its own field), and no query string or fragment (the plugin adds its own).
 */
export function normaliseBbbApiUrl(
    input: string,
    rules: BbbServerUrlRules,
): { url: string } | { error: string } {
    const value = (input ?? '').trim();
    if (!value || value.length > 500) {
        return { error: 'The BigBlueButton API URL is required and must be at most 500 characters.' };
    }
    let parsed: URL;
    try {
        parsed = new URL(value);
    } catch {
        return { error: 'The BigBlueButton API URL is not a valid URL.' };
    }
    if (parsed.protocol !== 'https:' && !(rules.allowInsecure && parsed.protocol === 'http:')) {
        return { error: 'The BigBlueButton API URL must use https.' };
    }
    if (parsed.username || parsed.password) {
        return { error: 'The BigBlueButton API URL must not contain a user name or password.' };
    }
    if (parsed.search || parsed.hash) {
        return { error: 'The BigBlueButton API URL must not contain a query string or a fragment.' };
    }
    if (!parsed.hostname) {
        return { error: 'The BigBlueButton API URL needs a host name.' };
    }
    return { url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') };
}
