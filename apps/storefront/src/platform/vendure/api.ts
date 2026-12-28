import type {TadaDocumentNode} from 'gql.tada';
import {print} from 'graphql';
import {headers as nextHeaders} from 'next/headers';
import {getAuthToken} from './auth-token';

const VENDURE_API_URL =
    process.env.VENDURE_SHOP_API_URL ||
    process.env.NEXT_PUBLIC_VENDURE_SHOP_API_URL ||
    'https://readonlydemo.vendure.io/shop-api';
const VENDURE_CHANNEL_TOKEN = process.env.VENDURE_CHANNEL_TOKEN || process.env.NEXT_PUBLIC_VENDURE_CHANNEL_TOKEN || '__default_channel__';
const VENDURE_AUTH_TOKEN_HEADER = process.env.VENDURE_AUTH_TOKEN_HEADER || 'vendure-auth-token';
const VENDURE_CHANNEL_TOKEN_HEADER = process.env.VENDURE_CHANNEL_TOKEN_HEADER || 'vendure-token';

interface VendureRequestOptions {
    token?: string;
    useAuthToken?: boolean;
    channelToken?: string;
    languageCode?: string;
    currencyCode?: string;
    fetch?: RequestInit;
    tags?: string[];
}

interface VendureResponse<T> {
    data?: T;
    errors?: Array<{ message: string; extensions?: { code?: string }; [key: string]: unknown }>;
}

/**
 * GraphQL errors returned by Vendure. Still an `Error` with the same joined message as before, but it keeps the
 * stable error codes (`extensions.code`, for example `FORBIDDEN`) so callers can branch on a code instead of
 * matching message text.
 */
export class VendureGraphQLError extends Error {
    readonly codes: string[];

    constructor(errors: NonNullable<VendureResponse<unknown>['errors']>) {
        super(errors.map(e => e.message).join(', '));
        this.name = 'VendureGraphQLError';
        this.codes = errors.map(e => e.extensions?.code).filter((code): code is string => typeof code === 'string');
    }

    hasCode(code: string): boolean {
        return this.codes.includes(code);
    }
}

/**
 * Extract the Vendure auth token from response headers
 */
function extractAuthToken(headers: Headers): string | null {
    return headers.get(VENDURE_AUTH_TOKEN_HEADER);
}

/**
 * Best-effort extraction of the end-user IP from incoming request headers so
 * Vendure rate limits and captcha checks see the real client IP rather than the
 * storefront container's egress address. No-op in build/`use cache` contexts.
 */
async function getForwardedClientIp(): Promise<string | undefined> {
    try {
        const incoming = await nextHeaders();
        const cfIp = incoming.get('cf-connecting-ip')?.trim();
        if (cfIp) return cfIp;
        const xff = incoming.get('x-forwarded-for');
        if (xff) {
            const first = xff.split(',')[0]?.trim();
            if (first) return first;
        }
        const realIp = incoming.get('x-real-ip')?.trim();
        if (realIp) return realIp;
    } catch {
        // Not inside a dynamic request context (e.g. `use cache` or static build)
    }
    return undefined;
}


/**
 * Execute a GraphQL query against the Vendure API
 */
export async function query<TResult, TVariables>(
    document: TadaDocumentNode<TResult, TVariables>,
    ...[variables, options]: TVariables extends Record<string, never>
        ? [variables?: TVariables, options?: VendureRequestOptions]
        : [variables: TVariables, options?: VendureRequestOptions]
): Promise<{ data: TResult; token?: string }> {
    const {
        token,
        useAuthToken,
        channelToken,
        languageCode,
        currencyCode,
        fetch: fetchOptions,
        tags,
    } = options || {};

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(fetchOptions?.headers as Record<string, string>),
    };

    // Use the explicitly provided token, or fetch from cookies if useAuthToken is true
    let authToken = token;
    if (useAuthToken && !authToken) {
        authToken = await getAuthToken();
    }

    if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
    }

    // Set the channel token header (use provided channelToken or default)
    headers[VENDURE_CHANNEL_TOKEN_HEADER] = channelToken || VENDURE_CHANNEL_TOKEN;

    const url = new URL(VENDURE_API_URL!);
    if (languageCode) {
        url.searchParams.set('languageCode', languageCode);
    }
    if (currencyCode) {
        url.searchParams.set('currencyCode', currencyCode);
    }

    const response = await fetch(url.toString(), {
        ...fetchOptions,
        method: 'POST',
        headers,
        body: JSON.stringify({
            query: print(document),
            variables: variables || {},
        }),
        ...(tags && {next: {tags}}),
    });

    if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
    }

    const result: VendureResponse<TResult> = await response.json();

    if (result.errors) {
        throw new VendureGraphQLError(result.errors);
    }

    if (!result.data) {
        throw new Error('No data returned from Vendure API');
    }

    const newToken = extractAuthToken(response.headers);

    return {
        data: result.data,
        ...(newToken && {token: newToken}),
    };
}

/**
 * Execute a GraphQL mutation against the Vendure API
 */
export async function mutate<TResult, TVariables>(
    document: TadaDocumentNode<TResult, TVariables>,
    ...[variables, options]: TVariables extends Record<string, never>
        ? [variables?: TVariables, options?: VendureRequestOptions]
        : [variables: TVariables, options?: VendureRequestOptions]
): Promise<{ data: TResult; token?: string }> {
    const clientIp = await getForwardedClientIp();
    const mergedOptions: VendureRequestOptions | undefined = clientIp
        ? {
              ...options,
              fetch: {
                  ...options?.fetch,
                  headers: {
                      'X-Forwarded-For': clientIp,
                      ...(options?.fetch?.headers as Record<string, string> | undefined),
                  },
              },
          }
        : options;
    // Mutations use the same underlying implementation as queries in GraphQL
    // @ts-expect-error - Complex conditional type inference, runtime behavior is correct
    return query(document, variables, mergedOptions);
}

/**
 * Execute a GraphQL mutation with a file upload using the GraphQL multipart
 * request specification (https://github.com/jaydenseric/graphql-multipart-request-spec).
 *
 * This is required for mutations that use the `Upload` scalar, such as
 * `setCustomerAvatar(file: Upload!)`.
 */
export async function mutateWithFile<TResult, TVariables>(
    document: TadaDocumentNode<TResult, TVariables>,
    variables: TVariables,
    file: File,
    fileVariableName: string,
    options: VendureRequestOptions = {},
): Promise<{ data: TResult; token?: string }> {
    const {
        token,
        useAuthToken,
        channelToken,
        languageCode,
        currencyCode,
    } = options;

    let authToken = token;
    if (useAuthToken && !authToken) {
        authToken = await getAuthToken();
    }

    const url = new URL(VENDURE_API_URL!);
    if (languageCode) {
        url.searchParams.set('languageCode', languageCode);
    }
    if (currencyCode) {
        url.searchParams.set('currencyCode', currencyCode);
    }

    // Build the GraphQL multipart request per the spec:
    // - "operations": JSON with query and variables (file vars set to null)
    // - "map": JSON mapping file indices to variable paths
    // - file fields: the actual file(s)
    const operations = {
        query: print(document),
        variables: {
            ...variables,
            [fileVariableName]: null,
        },
    };

    const map = {
        '0': [`variables.${fileVariableName}`],
    };

    const formData = new FormData();
    formData.append('operations', JSON.stringify(operations));
    formData.append('map', JSON.stringify(map));
    formData.append('0', file);

    const headers = buildHeaders({channelToken}, authToken);
    headers['Apollo-Require-Preflight'] = 'true';
    const clientIp = await getForwardedClientIp();
    if (clientIp) {
        headers['X-Forwarded-For'] = clientIp;
    }
    // Do NOT set Content-Type; the browser sets it with the boundary for FormData

    const response = await fetch(url.toString(), {
        method: 'POST',
        headers,
        body: formData,
    });

    if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
    }

    const result: VendureResponse<TResult> = await response.json();

    if (result.errors) {
        throw new VendureGraphQLError(result.errors);
    }

    if (!result.data) {
        throw new Error('No data returned from Vendure API');
    }

    const newToken = extractAuthToken(response.headers);

    return {
        data: result.data,
        ...(newToken && {token: newToken}),
    };
}

/**
 * Build the standard Vendure headers (auth + channel)
 */
function buildHeaders(options: VendureRequestOptions = {}, authToken?: string): Record<string, string> {
    const headers: Record<string, string> = {
        ...(options.fetch?.headers as Record<string, string>),
    };

    if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
    }

    headers[VENDURE_CHANNEL_TOKEN_HEADER] = options.channelToken || VENDURE_CHANNEL_TOKEN;

    return headers;
}
