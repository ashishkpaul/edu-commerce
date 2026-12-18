import gql from 'graphql-tag';

/**
 * Admin API for BBB (ADR-007, portal only). The shared secret can be written but is never returned:
 * `BbbServer` carries only `hasSecret`. The room, meeting and allowance reads feed the Dashboard. A seller Role
 * holds `ReadBbbRooms` and sees only its own Channel (server and error detail hidden); the Default Channel sees
 * every seller. Servers, allowance corrections and correction history are platform only (DEC-080).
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

    enum BbbRoomState {
        IDLE
        PROVISIONING
        ACTIVE
        FAILED
    }

    enum BbbMeetingState {
        PENDING
        PROVISIONING
        ACTIVE
        COMPLETED
        FAILED
    }

    "What a seller Channel may still use today and this month, in seconds. Day and month are Asia/Kolkata."
    type BbbAllowanceSummary {
        dayKey: String!
        monthKey: String!
        dailyCapSeconds: Int!
        monthlyCapSeconds: Int!
        usedTodaySeconds: Int!
        usedThisMonthSeconds: Int!
        allowedSeconds: Int!
    }

    "Whether the caller sees the whole platform (Default Channel) or only its own seller Channel."
    type BbbViewScope {
        platform: Boolean!
        channelId: ID!
    }

    type BbbMeetingSummary {
        id: ID!
        createdAt: DateTime!
        roomId: ID!
        channelId: ID!
        serverId: ID
        state: BbbMeetingState!
        scheduledEndAt: DateTime
        startedAt: DateTime
        endedAt: DateTime
        attemptCount: Int!
        lastError: String
        reservedSeconds: Int
        usedSeconds: Int
    }

    type BbbFreeRoomSummary {
        id: ID!
        channelId: ID!
        channelCode: String
        sellerName: String
        name: String!
        state: BbbRoomState!
        lastError: String
        failureCount: Int!
        updatedAt: DateTime!
        openMeeting: BbbMeetingSummary
        allowance: BbbAllowanceSummary!
    }

    type BbbFreeRoomList {
        items: [BbbFreeRoomSummary!]!
        totalItems: Int!
    }

    type BbbMeetingList {
        items: [BbbMeetingSummary!]!
        totalItems: Int!
    }

    type BbbUsageAdjustmentRecord {
        id: ID!
        createdAt: DateTime!
        channelId: ID!
        dayKey: String!
        deltaSeconds: Int!
        reason: String!
    }

    input BbbFreeRoomListOptions {
        skip: Int
        take: Int
        state: BbbRoomState
        channelId: ID
    }

    input BbbMeetingListOptions {
        skip: Int
        take: Int
        state: BbbMeetingState
        channelId: ID
        roomId: ID
    }

    "A correction to one day of free-room use. A negative value credits minutes, a positive one adds them."
    input AdjustBbbAllowanceInput {
        channelId: ID!
        "YYYY-MM-DD in Asia/Kolkata. Today when omitted."
        dayKey: String
        deltaMinutes: Int!
        reason: String!
    }

    extend type Query {
        bbbServers: [BbbServer!]!
        bbbServer(id: ID!): BbbServer
        bbbViewScope: BbbViewScope!
        bbbFreeRooms(options: BbbFreeRoomListOptions): BbbFreeRoomList!
        bbbMeetings(options: BbbMeetingListOptions): BbbMeetingList!
        bbbUsageAdjustments(channelId: ID!, take: Int): [BbbUsageAdjustmentRecord!]!
    }

    extend type Mutation {
        createBbbServer(input: CreateBbbServerInput!): BbbServer!
        updateBbbServer(input: UpdateBbbServerInput!): BbbServer!
        setBbbServerSecret(id: ID!, secret: String!): BbbServer!
        adjustBbbAllowance(input: AdjustBbbAllowanceInput!): BbbUsageAdjustmentRecord!
    }
`;
