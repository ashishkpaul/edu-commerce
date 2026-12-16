import { Inject, Injectable } from '@nestjs/common';
import { EntityNotFoundError, ID, Logger, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';

import { BBB_CHECKSUM_ALGORITHMS, BbbChecksumAlgorithm, DEFAULT_BBB_CHECKSUM_ALGORITHM } from '../bbb.types';
import { normaliseBbbApiUrl } from '../bbb-server-url';
import { BBB_NAME_MAX_LENGTH, BBB_PLUGIN_OPTIONS, loggerCtx } from '../constants';
import { ResolvedBigBlueButtonPluginOptions } from '../bigbluebutton.options';
import { BbbServer } from '../entities/bbb-server.entity';
import { BbbSecretCipherService } from './bbb-secret-cipher.service';

export interface CreateBbbServerInput {
    name: string;
    apiUrl: string;
    secret: string;
    checksumAlgorithm?: BbbChecksumAlgorithm | null;
    enabled?: boolean | null;
}

export interface UpdateBbbServerInput {
    id: ID;
    name?: string | null;
    apiUrl?: string | null;
    checksumAlgorithm?: BbbChecksumAlgorithm | null;
    enabled?: boolean | null;
}

/** What leaves the service. The encrypted secret is never part of it, only whether one is set. */
export interface BbbServerView {
    id: ID;
    createdAt: Date;
    updatedAt: Date;
    name: string;
    apiUrl: string;
    checksumAlgorithm: BbbChecksumAlgorithm;
    enabled: boolean;
    hasSecret: boolean;
}

/** A BBB server with its secret in memory, for signing a call. Never returned from an API or logged. */
export interface BbbServerCredentials {
    id: ID;
    apiUrl: string;
    secret: string;
    checksumAlgorithm: BbbChecksumAlgorithm;
}

const MIN_SECRET_LENGTH = 16;
const MAX_SECRET_LENGTH = 255;

@Injectable()
export class BbbServerService {
    constructor(
        private readonly connection: TransactionalConnection,
        private readonly cipher: BbbSecretCipherService,
        @Inject(BBB_PLUGIN_OPTIONS) private readonly options: ResolvedBigBlueButtonPluginOptions,
    ) {}

    async list(ctx: RequestContext): Promise<BbbServerView[]> {
        const servers = await this.connection.getRepository(ctx, BbbServer).find({ order: { id: 'ASC' } });
        return servers.map(server => this.toView(server));
    }

    async get(ctx: RequestContext, id: ID): Promise<BbbServerView | undefined> {
        const server = await this.connection.getRepository(ctx, BbbServer).findOne({ where: { id } });
        return server ? this.toView(server) : undefined;
    }

    async create(ctx: RequestContext, input: CreateBbbServerInput): Promise<BbbServerView> {
        const name = this.validName(input.name);
        const apiUrl = this.validUrl(input.apiUrl);
        const secretEncrypted = this.encryptSecret(input.secret);
        await this.assertNameFree(ctx, name);
        const saved = await this.connection.getRepository(ctx, BbbServer).save(
            new BbbServer({
                name,
                apiUrl,
                secretEncrypted,
                checksumAlgorithm: this.validAlgorithm(input.checksumAlgorithm),
                enabled: input.enabled ?? true,
            }),
        );
        Logger.info(`BBB server ${saved.id} created`, loggerCtx);
        return this.toView(saved);
    }

    async update(ctx: RequestContext, input: UpdateBbbServerInput): Promise<BbbServerView> {
        const repo = this.connection.getRepository(ctx, BbbServer);
        const server = await repo.findOne({ where: { id: input.id } });
        if (!server) {
            throw new EntityNotFoundError('BbbServer', input.id);
        }
        if (input.name != null) {
            const name = this.validName(input.name);
            if (name !== server.name) {
                await this.assertNameFree(ctx, name);
            }
            server.name = name;
        }
        if (input.apiUrl != null) {
            server.apiUrl = this.validUrl(input.apiUrl);
        }
        if (input.checksumAlgorithm != null) {
            server.checksumAlgorithm = this.validAlgorithm(input.checksumAlgorithm);
        }
        if (input.enabled != null) {
            server.enabled = input.enabled;
        }
        const saved = await repo.save(server);
        Logger.info(`BBB server ${saved.id} updated`, loggerCtx);
        return this.toView(saved);
    }

    /** Replaces the shared secret. The old one is gone and cannot be read back. */
    async setSecret(ctx: RequestContext, id: ID, secret: string): Promise<BbbServerView> {
        const repo = this.connection.getRepository(ctx, BbbServer);
        const server = await repo.findOne({ where: { id } });
        if (!server) {
            throw new EntityNotFoundError('BbbServer', id);
        }
        server.secretEncrypted = this.encryptSecret(secret);
        const saved = await repo.save(server);
        Logger.info(`BBB server ${saved.id} secret replaced`, loggerCtx);
        return this.toView(saved);
    }

    /**
     * The server that new meetings go to in release 1.0: the enabled server with the lowest id, so the
     * choice is stable. Pools and health-aware placement arrive in release 1.1 (PLUGIN-ROADMAP B10).
     */
    async pickServerForNewMeeting(ctx: RequestContext): Promise<BbbServer | undefined> {
        const servers = await this.connection
            .getRepository(ctx, BbbServer)
            .find({ where: { enabled: true }, order: { id: 'ASC' }, take: 1 });
        return servers[0];
    }

    /** Decrypts a server's secret for one signed call. A server whose secret cannot be read is an error, not a guess. */
    async getCredentials(ctx: RequestContext, id: ID): Promise<BbbServerCredentials> {
        const server = await this.connection.getRepository(ctx, BbbServer).findOne({ where: { id } });
        if (!server) {
            throw new EntityNotFoundError('BbbServer', id);
        }
        return {
            id: server.id,
            apiUrl: server.apiUrl,
            secret: this.cipher.decrypt(server.secretEncrypted).plaintext,
            checksumAlgorithm: server.checksumAlgorithm,
        };
    }

    private toView(server: BbbServer): BbbServerView {
        return {
            id: server.id,
            createdAt: server.createdAt,
            updatedAt: server.updatedAt,
            name: server.name,
            apiUrl: server.apiUrl,
            checksumAlgorithm: server.checksumAlgorithm,
            enabled: server.enabled,
            hasSecret: Boolean(server.secretEncrypted),
        };
    }

    private validName(value: string): string {
        const name = (value ?? '').trim();
        if (!name || name.length > BBB_NAME_MAX_LENGTH) {
            throw new UserInputError(`The server name is required and must be at most ${BBB_NAME_MAX_LENGTH} characters.`);
        }
        return name;
    }

    private validUrl(value: string): string {
        const result = normaliseBbbApiUrl(value, { allowInsecure: this.options.allowInsecureServerUrls });
        if ('error' in result) {
            throw new UserInputError(result.error);
        }
        return result.url;
    }

    private validAlgorithm(value: BbbChecksumAlgorithm | null | undefined): BbbChecksumAlgorithm {
        const algorithm = value ?? DEFAULT_BBB_CHECKSUM_ALGORITHM;
        if (!BBB_CHECKSUM_ALGORITHMS.includes(algorithm)) {
            throw new UserInputError(`The checksum algorithm must be one of ${BBB_CHECKSUM_ALGORITHMS.join(', ')}.`);
        }
        return algorithm;
    }

    private encryptSecret(secret: string): string {
        const value = secret ?? '';
        if (value.length < MIN_SECRET_LENGTH || value.length > MAX_SECRET_LENGTH) {
            throw new UserInputError(
                `The BigBlueButton secret must be between ${MIN_SECRET_LENGTH} and ${MAX_SECRET_LENGTH} characters.`,
            );
        }
        if (!this.cipher.isConfigured()) {
            // An operator problem, not an input problem: say what to set without echoing anything.
            throw new Error('BBB_SERVER_SECRET_ENCRYPTION_KEY must be set before a BBB server secret can be stored.');
        }
        return this.cipher.encrypt(value);
    }

    private async assertNameFree(ctx: RequestContext, name: string): Promise<void> {
        const existing = await this.connection.getRepository(ctx, BbbServer).findOne({ where: { name } });
        if (existing) {
            throw new UserInputError(`A BigBlueButton server named "${name}" already exists.`);
        }
    }
}
