import { createHash } from 'crypto';

import { BbbChecksumAlgorithm } from '../bbb.types';

/** BBB reads `+` as a space, so spaces are sent as `+` and everything else is percent-encoded. */
function encode(value: string): string {
    return encodeURIComponent(value).replace(/%20/g, '+');
}

/** Parameter names and values are UTF-8 text without control characters (BBB API reference, checksum rules). */
function assertClean(text: string): void {
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f]/.test(text)) {
        throw new Error('BBB API parameters must not contain control characters.');
    }
}

/**
 * The query string for a BBB call, without the checksum. Parameters keep the order they are given in and
 * undefined values are left out, so the string that is signed is exactly the string that is sent.
 */
export function buildBbbQuery(params: Record<string, string | number | boolean | undefined>): string {
    return Object.entries(params)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => {
            const text = String(value);
            assertClean(key);
            assertClean(text);
            return `${encode(key)}=${encode(text)}`;
        })
        .join('&');
}

/**
 * BBB checksum: the hash of `callName + queryString + sharedSecret` (without `checksum`), as lower-case hex.
 * `algorithm` must be one the server accepts (`supportedChecksumAlgorithms` in bbb-web).
 */
export function bbbChecksum(
    callName: string,
    query: string,
    secret: string,
    algorithm: BbbChecksumAlgorithm,
): string {
    return createHash(algorithm).update(`${callName}${query}${secret}`, 'utf8').digest('hex');
}

/** The full signed URL for a call. Never log it: the checksum is derived from the secret. */
export function signedBbbUrl(
    apiUrl: string,
    callName: string,
    params: Record<string, string | number | boolean | undefined>,
    secret: string,
    algorithm: BbbChecksumAlgorithm,
): string {
    const query = buildBbbQuery(params);
    const checksum = bbbChecksum(callName, query, secret, algorithm);
    return `${apiUrl}/${callName}?${query ? `${query}&` : ''}checksum=${checksum}`;
}
