import { describe, expect, it } from 'vitest';

import { normaliseProviderBaseUrl } from '../provider/provider-url';

const strict = { allowInsecure: false };

describe('normaliseProviderBaseUrl', () => {
    it('accepts https and trims a trailing slash', () => {
        expect(normaliseProviderBaseUrl(' https://driver.example.test/api/ ', strict)).toEqual({ url: 'https://driver.example.test/api' });
        expect(normaliseProviderBaseUrl('https://driver.example.test', strict)).toEqual({ url: 'https://driver.example.test' });
    });

    it('refuses plain http unless the caller allows it', () => {
        expect('error' in normaliseProviderBaseUrl('http://driver.example.test', strict)).toBe(true);
        expect(normaliseProviderBaseUrl('http://127.0.0.1:9000', { allowInsecure: true })).toEqual({ url: 'http://127.0.0.1:9000' });
    });

    it.each([
        ['empty', ''],
        ['not a URL', 'not a url'],
        ['ftp', 'ftp://driver.example.test'],
        ['credentials', 'https://user:pass@driver.example.test'],
        ['query string', 'https://driver.example.test/?x=1'],
        ['fragment', 'https://driver.example.test/#x'],
        ['too long', `https://driver.example.test/${'a'.repeat(500)}`],
    ])('refuses %s', (_label, input) => {
        expect('error' in normaliseProviderBaseUrl(input, { allowInsecure: true })).toBe(true);
    });

    it('never repeats the input in an error', () => {
        const result = normaliseProviderBaseUrl('https://user:SECRET-SENTINEL@driver.example.test', strict);
        expect(JSON.stringify(result)).not.toContain('SECRET-SENTINEL');
    });
});
