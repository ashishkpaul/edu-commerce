import { Inject, Injectable, Optional } from '@nestjs/common';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

import { BBB_PLUGIN_OPTIONS } from '../constants';
import {
    MIN_ENCRYPTION_KEY_LENGTH,
    ResolvedBigBlueButtonPluginOptions,
    resolveBigBlueButtonOptions,
} from '../bigbluebutton.options';

const ALGORITHM = 'aes-256-gcm';
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const VERSION = 'v1';
const KDF_INFO = Buffer.from('saa9vi-bbb-server-secret-v1', 'utf8');

/**
 * AES-256-GCM for BBB server secrets (PLUGIN-ROADMAP B12). Each secret gets its own random salt, so the
 * data key differs per record, and the master key can be rotated: new secrets use the primary key and
 * `decrypt` falls back to the previous key. The key is random text, not a password, so HKDF is the right
 * derivation and costs nothing per BBB call. No error message ever contains key or secret material.
 */
@Injectable()
export class BbbSecretCipherService {
    private readonly options: ResolvedBigBlueButtonPluginOptions;

    constructor(
        @Optional()
        @Inject(BBB_PLUGIN_OPTIONS)
        options?: ResolvedBigBlueButtonPluginOptions,
    ) {
        this.options = options ?? resolveBigBlueButtonOptions();
    }

    /** True when a usable master key is configured. */
    isConfigured(): boolean {
        return this.keyUsable(this.options.serverSecretEncryptionKey);
    }

    encrypt(plaintext: string): string {
        const masterKey = this.requirePrimaryKey();
        const salt = randomBytes(SALT_LENGTH);
        const iv = randomBytes(IV_LENGTH);
        const cipher = createCipheriv(ALGORITHM, this.deriveKey(masterKey, salt), iv);
        const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
        const packed = Buffer.concat([salt, iv, cipher.getAuthTag(), ciphertext]).toString('base64');
        return `${VERSION}:${packed}`;
    }

    decrypt(encoded: string): { plaintext: string; usedPreviousKey: boolean } {
        const primary = this.requirePrimaryKey();
        const payload = encoded.startsWith(`${VERSION}:`) ? encoded.slice(VERSION.length + 1) : encoded;
        try {
            return { plaintext: this.decryptWith(payload, primary), usedPreviousKey: false };
        } catch {
            const previous = this.options.previousServerSecretEncryptionKey;
            if (this.keyUsable(previous)) {
                try {
                    return { plaintext: this.decryptWith(payload, previous as string), usedPreviousKey: true };
                } catch {
                    // fall through to the generic error
                }
            }
            throw new Error('Unable to decrypt the stored BigBlueButton server secret.');
        }
    }

    /** True when the stored value was written with a key that is no longer the primary one. */
    needsReEncryption(encoded: string): boolean {
        try {
            return this.decrypt(encoded).usedPreviousKey;
        } catch {
            return false;
        }
    }

    private decryptWith(payload: string, masterKey: string): string {
        const raw = Buffer.from(payload, 'base64');
        if (raw.length < SALT_LENGTH + IV_LENGTH + TAG_LENGTH + 1) {
            throw new Error('short');
        }
        const salt = raw.subarray(0, SALT_LENGTH);
        const iv = raw.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
        const tag = raw.subarray(SALT_LENGTH + IV_LENGTH, SALT_LENGTH + IV_LENGTH + TAG_LENGTH);
        const ciphertext = raw.subarray(SALT_LENGTH + IV_LENGTH + TAG_LENGTH);
        const decipher = createDecipheriv(ALGORITHM, this.deriveKey(masterKey, salt), iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    }

    private deriveKey(masterKey: string, salt: Buffer): Buffer {
        return Buffer.from(hkdfSync('sha256', Buffer.from(masterKey, 'utf8'), salt, KDF_INFO, KEY_LENGTH));
    }

    private requirePrimaryKey(): string {
        const key = this.options.serverSecretEncryptionKey;
        if (!this.keyUsable(key)) {
            throw new Error(
                `BBB_SERVER_SECRET_ENCRYPTION_KEY is not set or shorter than ${MIN_ENCRYPTION_KEY_LENGTH} characters.`,
            );
        }
        return key as string;
    }

    private keyUsable(key: string | undefined): boolean {
        return typeof key === 'string' && key.length >= MIN_ENCRYPTION_KEY_LENGTH;
    }
}
