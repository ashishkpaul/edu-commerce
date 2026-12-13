import { Inject, Injectable, Optional } from '@nestjs/common';
import {
    createCipheriv,
    createDecipheriv,
    createHmac,
    randomBytes,
    scrypt,
    timingSafeEqual,
} from 'crypto';
import { promisify } from 'util';

import { RAZORPAY_COMMERCE_PLUGIN_OPTIONS } from '../constants';
import {
    ResolvedRazorpayCommercePluginOptions,
    resolveRazorpayCommerceOptions,
} from '../razorpay-commerce.options';

const scryptAsync = promisify(scrypt);

const ALGORITHM = 'aes-256-gcm';
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const CURRENT_VERSION = 'v1';

/**
 * Provides AES-256-GCM credential encryption with key rotation (P5)
 * and constant-time HMAC-SHA256 verification for Razorpay payments and webhooks (P3, P6).
 */
@Injectable()
export class CredentialCipherService {
    private readonly options: ResolvedRazorpayCommercePluginOptions;

    constructor(
        @Optional()
        @Inject(RAZORPAY_COMMERCE_PLUGIN_OPTIONS)
        options?: ResolvedRazorpayCommercePluginOptions,
    ) {
        this.options = options ?? resolveRazorpayCommerceOptions();
    }

    async encrypt(plaintext: string): Promise<string> {
        const masterKey = this.requirePrimaryMasterKey();
        const salt = randomBytes(SALT_LENGTH);
        const iv = randomBytes(IV_LENGTH);
        const derived = (await scryptAsync(masterKey, salt, KEY_LENGTH)) as Buffer;

        const cipher = createCipheriv(ALGORITHM, derived, iv);
        const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();

        const packed = Buffer.concat([salt, iv, tag, ciphertext]).toString('base64');
        return `${CURRENT_VERSION}:${packed}`;
    }

    async decrypt(encoded: string): Promise<{ plaintext: string; usedPreviousKey: boolean }> {
        const masterKey = this.requirePrimaryMasterKey();
        const previousKey = this.options.previousEncryptionKey;

        const payload = encoded.startsWith(`${CURRENT_VERSION}:`)
            ? encoded.slice(CURRENT_VERSION.length + 1)
            : encoded;

        try {
            const plaintext = await this.decryptWithMasterKey(payload, masterKey);
            return { plaintext, usedPreviousKey: false };
        } catch (primaryErr) {
            if (previousKey) {
                try {
                    const plaintext = await this.decryptWithMasterKey(payload, previousKey);
                    return { plaintext, usedPreviousKey: true };
                } catch {
                    // Fall through to sanitized error so no key material leaks.
                }
            }
            throw new Error('Unable to decrypt stored gateway credentials.');
        }
    }

    verifyWebhookSignature(rawBody: Buffer, signatureHeader: string, secret: string): boolean {
        if (!rawBody || !signatureHeader || !secret) {
            return false;
        }
        const expectedHex = createHmac('sha256', secret).update(rawBody).digest('hex');
        return this.constantTimeHexEqual(expectedHex, signatureHeader.trim());
    }

    verifyPaymentSignature(
        razorpayOrderId: string,
        razorpayPaymentId: string,
        signature: string,
        secret: string,
    ): boolean {
        if (!razorpayOrderId || !razorpayPaymentId || !signature || !secret) {
            return false;
        }
        const expectedHex = createHmac('sha256', secret)
            .update(`${razorpayOrderId}|${razorpayPaymentId}`)
            .digest('hex');
        return this.constantTimeHexEqual(expectedHex, signature.trim());
    }

    private constantTimeHexEqual(expectedHex: string, actualHex: string): boolean {
        const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'utf8');
        const actualBuf = Buffer.from(actualHex.toLowerCase(), 'utf8');
        if (expectedBuf.length !== actualBuf.length || expectedBuf.length === 0) {
            return false;
        }
        return timingSafeEqual(expectedBuf, actualBuf);
    }

    private async decryptWithMasterKey(base64Payload: string, masterKey: string): Promise<string> {
        const data = Buffer.from(base64Payload, 'base64');
        const minLen = SALT_LENGTH + IV_LENGTH + TAG_LENGTH + 1;
        if (data.length < minLen) {
            throw new Error('Malformed encrypted payload');
        }
        const salt = data.subarray(0, SALT_LENGTH);
        const iv = data.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
        const tag = data.subarray(SALT_LENGTH + IV_LENGTH, SALT_LENGTH + IV_LENGTH + TAG_LENGTH);
        const ciphertext = data.subarray(SALT_LENGTH + IV_LENGTH + TAG_LENGTH);

        const derived = (await scryptAsync(masterKey, salt, KEY_LENGTH)) as Buffer;
        const decipher = createDecipheriv(ALGORITHM, derived, iv);
        decipher.setAuthTag(tag);

        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    }

    private requirePrimaryMasterKey(): string {
        if (this.options.encryptionKey) {
            return this.options.encryptionKey;
        }
        if (this.options.allowDevFallbackKey) {
            return 'dev-only-razorpay-credential-cipher-fallback-key';
        }
        throw new Error(
            'RAZORPAY_CREDENTIAL_ENCRYPTION_KEY must be configured via RazorpayCommercePlugin.init()',
        );
    }
}
