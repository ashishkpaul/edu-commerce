import gql from 'graphql-tag';

/**
 * Admin API for BBB servers (ADR-007, portal only). The shared secret can be written but is never returned:
 * `BbbServer` carries only `hasSecret`.
 */
export const bbbAdminApiSchema = gql`
    type BbbServer {
        id: ID!
        createdAt: DateTime!
        updatedAt: DateTime!
        name: String!
        apiUrl: String!
        checksumAlgorithm: String!
        enabled: Boolean!
        hasSecret: Boolean!
    }

    input CreateBbbServerInput {
        name: String!
        apiUrl: String!
        secret: String!
        checksumAlgorithm: String
        enabled: Boolean
    }

    input UpdateBbbServerInput {
        id: ID!
        name: String
        apiUrl: String
        checksumAlgorithm: String
        enabled: Boolean
    }

    extend type Query {
        bbbServers: [BbbServer!]!
        bbbServer(id: ID!): BbbServer
    }

    extend type Mutation {
        createBbbServer(input: CreateBbbServerInput!): BbbServer!
        updateBbbServer(input: UpdateBbbServerInput!): BbbServer!
        setBbbServerSecret(id: ID!, secret: String!): BbbServer!
    }
`;
