import gql from 'graphql-tag';

/**
 * Admin API for BBB (ADR-007, portal only). The shared secret can be written but is never returned:
 * `BbbServer` carries only `hasSecret`. The room, meeting and allowance reads feed the Dashboard. A seller Role
 * holds `ReadBbbRooms` and sees only its own Channel (server and error detail hidden); the Default Channel sees
 * every seller. Servers, allowance corrections and correction history are platform only (DEC-080). A seller also
 * holds `ManageBbbRoom` to start, join and invite for its own free room (DEC-084).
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

    enum BbbAccessOutcome {
        "A meeting is running: a join link can be issued."
        JOIN
        "A meeting is being created: ask again in a moment."
        WAIT
        "No meeting is open and one may be started."
        START
        DENY
    }

    enum BbbAccessReason {
        SELLER_NOT_ACTIVE
        PLATFORM_VIEW
        ROOM_MISSING
        ALLOWANCE_EXHAUSTED
        NO_SERVER
        NOT_STARTED
        "The seller's availability window has not opened yet."
        NOT_OPEN_YET
        "The seller's availability window has ended."
        WINDOW_CLOSED
        MEETING_ENDED
        INVITE_INVALID
    }

    "What the seller may do with its own free room right now. The preview and the join action use one policy."
    type BbbRoomAccess {
        outcome: BbbAccessOutcome!
        reason: BbbAccessReason
        "A sentence the Dashboard can show when the outcome is DENY."
        message: String
        meetingState: BbbMeetingState
        "Minutes a new meeting could run."
        allowedMinutes: Int!
        "The room's availability window (UTC). Both null means always available."
        availableFrom: DateTime
        availableUntil: DateTime
    }

    "Empty values clear that side of the window. A window never starts a meeting."
    input SetBbbRoomAvailabilityInput {
        availableFrom: DateTime
        availableUntil: DateTime
    }

    "The moderator join. The link is built per request, opens the meeting and is never stored."
    type BbbModeratorJoin {
        access: BbbRoomAccess!
        url: String
    }

    "The invite for the one person the seller invites. The token is shown once; only its hash is stored."
    type BbbInvite {
        token: String!
        "The full link when the deployment has a join page configured."
        inviteUrl: String
        expiresAt: DateTime!
        maxUses: Int!
    }

    extend type Query {
        bbbRoomAccess: BbbRoomAccess!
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
        startBbbFreeMeeting: BbbRoomAccess!
        joinBbbFreeMeeting: BbbModeratorJoin!
        createBbbInvite: BbbInvite!
        setBbbRoomAvailability(input: SetBbbRoomAvailabilityInput!): BbbRoomAccess!
    }
`;

/**
 * Shop API for the invited person (Task 14.4). The invite token is the credential; there is no account. Reasons
 * are coarse on purpose: an invalid, used or revoked link and a suspended seller must not be told apart from a
 * room that is simply not available.
 */
export const bbbShopApiSchema = gql`
    enum BbbAttendeeOutcome {
        JOIN
        WAIT
        DENY
    }

    enum BbbAttendeeReason {
        INVITE_INVALID
        NOT_STARTED
        "The seller's availability window has not opened yet; see opensAt."
        NOT_OPEN_YET
        "The seller's availability window has ended."
        CLOSED
        NOT_AVAILABLE
    }

    type BbbAttendeeAccess {
        outcome: BbbAttendeeOutcome!
        reason: BbbAttendeeReason
        "Only with NOT_OPEN_YET."
        opensAt: DateTime
    }

    type BbbAttendeeJoin {
        outcome: BbbAttendeeOutcome!
        reason: BbbAttendeeReason
        opensAt: DateTime
        url: String
    }

    extend type Query {
        bbbInviteAccess(token: String!): BbbAttendeeAccess!
    }

    extend type Mutation {
        joinBbbRoomAsAttendee(token: String!, displayName: String!): BbbAttendeeJoin!
    }
`;
