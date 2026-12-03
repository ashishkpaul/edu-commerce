import { describe, expect, it, beforeEach, afterEach } from 'vitest';

import { encryptVerificationToken, decryptVerificationToken } from '../configuration/email.token-encryption';

describe('Email token encryption', () => {
    beforeEach(() => {
        process.env.EMAIL_TOKEN_ENCRYPTION_KEY = 'test-encryption-key-32-bytes-long!!!';
        process.env.APP_ENV = 'dev';
    });

    afterEach(() => {
        delete process.env.EMAIL_TOKEN_ENCRYPTION_KEY;
        delete process.env.APP_ENV;
    });

    it('should encrypt and decrypt a verification token', async () => {
        const rawToken = 'raw-verification-token-12345';
        const encrypted = await encryptVerificationToken(rawToken);
        const decrypted = await decryptVerificationToken(encrypted);
        expect(decrypted).toBe(rawToken);
    });

    it('should throw on invalid encrypted token', async () => {
        await expect(decryptVerificationToken('invalid-base64!!!')).rejects.toThrow(
            'Invalid verification token.',
        );
    });

    it('should not include plaintext token in encrypted output', async () => {
        const rawToken = 'sensitive-token';
        const encrypted = await encryptVerificationToken(rawToken);
        expect(encrypted).not.toContain(rawToken);
    });
});