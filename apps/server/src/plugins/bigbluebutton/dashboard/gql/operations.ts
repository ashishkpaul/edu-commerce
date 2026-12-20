const MEETING_FIELDS = /* GraphQL */ `
    id
    createdAt
    roomId
    channelId
    serverId
    state
    scheduledEndAt
    startedAt
    endedAt
    attemptCount
    lastError
    reservedSeconds
    usedSeconds
`;

export const BBB_SERVERS_QUERY = /* GraphQL */ `
    query BbbServers {
        bbbServers {
            id
            name
            apiUrl
            checksumAlgorithm
            enabled
            hasSecret
            updatedAt
        }
    }
`;

export const CREATE_BBB_SERVER_MUTATION = /* GraphQL */ `
    mutation CreateBbbServer($input: CreateBbbServerInput!) {
        createBbbServer(input: $input) {
            id
        }
    }
`;

export const UPDATE_BBB_SERVER_MUTATION = /* GraphQL */ `
    mutation UpdateBbbServer($input: UpdateBbbServerInput!) {
        updateBbbServer(input: $input) {
            id
        }
    }
`;

export const SET_BBB_SERVER_SECRET_MUTATION = /* GraphQL */ `
    mutation SetBbbServerSecret($id: ID!, $secret: String!) {
        setBbbServerSecret(id: $id, secret: $secret) {
            id
        }
    }
`;

export const BBB_FREE_ROOMS_QUERY = /* GraphQL */ `
    query BbbFreeRooms($options: BbbFreeRoomListOptions) {
        bbbFreeRooms(options: $options) {
            totalItems
            items {
                id
                channelId
                channelCode
                sellerName
                name
                state
                lastError
                failureCount
                updatedAt
                openMeeting {
                    ${MEETING_FIELDS}
                }
                allowance {
                    dayKey
                    monthKey
                    dailyCapSeconds
                    monthlyCapSeconds
                    usedTodaySeconds
                    usedThisMonthSeconds
                    allowedSeconds
                }
            }
        }
    }
`;

export const BBB_MEETINGS_QUERY = /* GraphQL */ `
    query BbbMeetings($options: BbbMeetingListOptions) {
        bbbMeetings(options: $options) {
            totalItems
            items {
                ${MEETING_FIELDS}
            }
        }
    }
`;

export const BBB_USAGE_ADJUSTMENTS_QUERY = /* GraphQL */ `
    query BbbUsageAdjustments($channelId: ID!, $take: Int) {
        bbbUsageAdjustments(channelId: $channelId, take: $take) {
            id
            createdAt
            dayKey
            deltaSeconds
            reason
        }
    }
`;

export const ADJUST_BBB_ALLOWANCE_MUTATION = /* GraphQL */ `
    mutation AdjustBbbAllowance($input: AdjustBbbAllowanceInput!) {
        adjustBbbAllowance(input: $input) {
            id
        }
    }
`;

export const BBB_VIEW_SCOPE_QUERY = /* GraphQL */ `
    query BbbViewScope {
        bbbViewScope {
            platform
            channelId
        }
    }
`;

const ROOM_ACCESS_FIELDS = /* GraphQL */ `
    outcome
    reason
    message
    meetingState
    allowedMinutes
    availableFrom
    availableUntil
`;

export const BBB_ROOM_ACCESS_QUERY = /* GraphQL */ `
    query BbbRoomAccess {
        bbbRoomAccess {
            ${ROOM_ACCESS_FIELDS}
        }
    }
`;

export const START_BBB_FREE_MEETING_MUTATION = /* GraphQL */ `
    mutation StartBbbFreeMeeting {
        startBbbFreeMeeting {
            ${ROOM_ACCESS_FIELDS}
        }
    }
`;

export const JOIN_BBB_FREE_MEETING_MUTATION = /* GraphQL */ `
    mutation JoinBbbFreeMeeting {
        joinBbbFreeMeeting {
            url
            access {
                ${ROOM_ACCESS_FIELDS}
            }
        }
    }
`;

export const CREATE_BBB_INVITE_MUTATION = /* GraphQL */ `
    mutation CreateBbbInvite {
        createBbbInvite {
            token
            inviteUrl
            expiresAt
            maxUses
        }
    }
`;

export const SET_BBB_ROOM_AVAILABILITY_MUTATION = /* GraphQL */ `
    mutation SetBbbRoomAvailability($input: SetBbbRoomAvailabilityInput!) {
        setBbbRoomAvailability(input: $input) {
            ${ROOM_ACCESS_FIELDS}
        }
    }
`;
