import gql from 'graphql-tag';

export const dispatchAdminApiSchema = gql`
    enum DispatchEnrolmentStatus {
        NONE
        OPTED_IN
        APPROVED_ONLY
        ACTIVE
        SUSPENDED
    }

    type DispatchZone {
        id: ID!
        channelId: ID!
        zoneCode: String!
        provider: String!
        enabled: Boolean!
        pincodeAllowlist: [String!]!
        maxDistanceKm: Int!
        acceptanceWindowMinutes: Int!
        maxDeliveryAttempts: Int!
        maxPinAccuracyM: Int
    }

    type DispatchEnrolment {
        channelId: ID!
        status: DispatchEnrolmentStatus!
        optedInAt: DateTime
        approvedAt: DateTime
        suspendedAt: DateTime
    }

    type DispatchEnrolmentList {
        items: [DispatchEnrolment!]!
        totalItems: Int!
    }

    type DispatchAuditRecord {
        id: ID!
        createdAt: DateTime!
        channelId: ID!
        subject: String!
        action: String!
        actorUserId: ID
        previousValue: String
        newValue: String
        reason: String
    }

    type DispatchAuditRecordList {
        items: [DispatchAuditRecord!]!
        totalItems: Int!
    }

    type MyDispatchStatus {
        status: DispatchEnrolmentStatus!
        enabledZoneCodes: [String!]!
    }

    input SaveDispatchZoneInput {
        channelId: ID!
        zoneCode: String!
        pincodeAllowlist: [String!]!
        maxDistanceKm: Int
        acceptanceWindowMinutes: Int
        maxDeliveryAttempts: Int
        maxPinAccuracyM: Int
        reason: String!
    }

    extend type Query {
        dispatchZones(channelId: ID!): [DispatchZone!]!
        dispatchEnrolments(status: DispatchEnrolmentStatus, skip: Int, take: Int): DispatchEnrolmentList!
        dispatchAuditRecords(channelId: ID!, skip: Int, take: Int): DispatchAuditRecordList!
        myDispatchStatus: MyDispatchStatus!
    }

    extend type Mutation {
        saveDispatchZone(input: SaveDispatchZoneInput!): DispatchZone!
        setDispatchZoneEnabled(channelId: ID!, zoneCode: String!, enabled: Boolean!, reason: String!): DispatchZone!
        approveDispatchSeller(channelId: ID!, reason: String!): DispatchEnrolment!
        suspendDispatchSeller(channelId: ID!, reason: String!): DispatchEnrolment!
        reinstateDispatchSeller(channelId: ID!, reason: String!): DispatchEnrolment!
        optInToDispatch(reason: String): DispatchEnrolment!
    }
`;
