import { VendureConfig } from '@vendure/core';
import { SimpleGraphQLClient } from '@vendure/testing';

/**
 * Independent GraphQL clients, one per actor (Super Admin, each seller administrator, each buyer),
 * so a test can act as several people against the same server without sharing a session.
 */
export function newClient(
    config: Required<VendureConfig>,
    api: 'admin' | 'shop',
    channelToken?: string,
): SimpleGraphQLClient {
    const { port, adminApiPath, shopApiPath } = config.apiOptions;
    const path = api === 'admin' ? adminApiPath : shopApiPath;
    const client = new SimpleGraphQLClient(config, `http://localhost:${port}/${path}`);
    if (channelToken) {
        client.setChannelToken(channelToken);
    }
    return client;
}
