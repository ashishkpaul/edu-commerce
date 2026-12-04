import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'crypto';
import { promisify } from 'util';

import { Logger } from '@vendure/core';

const scryptAsync = promisify(scrypt);

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;
const SALT_LENGTH = 16;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;

const loggerCtx = 'EmailTokenEncryption';

/**
 * Derives an encryption key from the EMAIL_TOKEN_ENCRYPTION_KEY environment variable.
 * Falls back to a derivation from MCP_TOKEN_SECRET in development only.
 * In production, EMAIL_TOKEN_ENCRYPTION_KEY is required.
 */
async function getEncryptionKey(): Promise<Buffer> {
    const rawKey = process.env.EMAIL_TOKEN_ENCRYPTION_KEY;

    if (rawKey) {
        return Buffer.from(rawKey, 'utf8').subarray(0, KEY_LENGTH);
    }

    if (process.env.APP_ENV === 'dev' && process.env.MCP_TOKEN_SECRET) {
        const derived = (await scryptAsync(
            process.env.MCP_TOKEN_SECRET,
            'email-token-encryption-salt',
            KEY_LENGTH,
        )) as Buffer;
        return derived;
    }

    if (process.env.APP_ENV !== 'dev') {
        throw new Error(
            'EMAIL_TOKEN_ENCRYPTION_KEY is required in production for email token encryption.',
        );
    }

    // Dev-only fallback: derive from a static salt (not for production use)
    const derived = (await scryptAsync(
        'dev-email-token-key',
        'dev-salt',
        KEY_LENGTH,
    )) as Buffer;
    return derived;
}

/**
 * Encrypts a plaintext token using AES-256-GCM authenticated encryption.
 * Returns base64-encoded ciphertext: salt:iv:ciphertext:tag
 */
export async function encryptToken(plaintext: string): Promise<string> {
    const key = await getEncryptionKey();
    const salt = randomBytes(SALT_LENGTH);
    const iv = randomBytes(IV_LENGTH);

    const derivedKey = (await scryptAsync(key, salt, KEY_LENGTH)) as Buffer;
    const cipher = createCipheriv(ALGORITHM, derivedKey, iv);

    const ciphertext = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return Buffer.concat([salt, iv, tag, ciphertext]).toString('base64');
}

/**
 * Decrypts a token previously encrypted with encryptToken.
 * Expects base64-encoded ciphertext: salt:iv:tag:ciphertext
 */
export async function decryptToken(encrypted: string): Promise<string> {
    const key = await getEncryptionKey();
    const data = Buffer.from(encrypted, 'base64');

    const salt = data.subarray(0, SALT_LENGTH);
    const iv = data.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
    const tag = data.subarray(
        SALT_LENGTH + IV_LENGTH,
        SALT_LENGTH + IV_LENGTH + TAG_LENGTH,
    );
    const ciphertext = data.subarray(SALT_LENGTH + IV_LENGTH + TAG_LENGTH);

    const derivedKey = (await scryptAsync(key, salt, KEY_LENGTH)) as Buffer;
    const decipher = createDecipheriv(ALGORITHM, derivedKey, iv);
    decipher.setAuthTag(tag);

    return Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
    ]).toString('utf8');
}

/**
 * Encrypts a verification token for safe inclusion in persisted email job payloads.
 * The raw token is never stored in plaintext in the queue.
 */
export async function encryptVerificationToken(rawToken: string): Promise<string> {
    return encryptToken(rawToken);
}

/**
 * Decrypts a verification token from an email link or job payload.
 * Throws if the token cannot be decrypted (tampered or wrong key).
 */
export async function decryptVerificationToken(encryptedToken: string): Promise<string> {
    try {
        return await decryptToken(encryptedToken);
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        Logger.error(
            `Failed to decrypt verification token: ${message}`,
            loggerCtx,
        );
        throw new Error('Invalid verification token.');
    }
}