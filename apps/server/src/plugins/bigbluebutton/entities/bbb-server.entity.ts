import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

import { BbbChecksumAlgorithm, DEFAULT_BBB_CHECKSUM_ALGORITHM } from '../bbb.types';

/**
 * One BigBlueButton server (PLUGIN-ROADMAP B12). Release 1.0 uses a single enabled server; pools arrive in
 * release 1.1 (ADR-006). The shared secret is stored encrypted with AES-256-GCM and no API returns it, only
 * whether one is set. It is decrypted in memory for the moment a BBB call is signed.
 */
@Entity('bbb_server')
@Index('IDX_bbb_server_name', ['name'], { unique: true })
export class BbbServer extends VendureEntity {
    constructor(input?: DeepPartial<BbbServer>) {
        super(input);
    }

    @Column({ type: 'varchar', length: 100 })
    name: string;

    /** The BBB API base, for example `https://bbb.example.com/bigbluebutton/api`, without a trailing slash. */
    @Column({ type: 'varchar', length: 500 })
    apiUrl: string;

    /** `v1:` plus base64 of salt, IV, auth tag and ciphertext. Never selected into an API response. */
    @Column({ type: 'text' })
    secretEncrypted: string;

    @Column({ type: 'varchar', length: 10, default: DEFAULT_BBB_CHECKSUM_ALGORITHM })
    checksumAlgorithm: BbbChecksumAlgorithm;

    @Column({ type: 'boolean', default: true })
    enabled: boolean;
}
