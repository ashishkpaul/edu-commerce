---
type: minor
areas:
  - bbb-join
---

## Intent

Let the join page tell an invited person when a seller's live room is not open yet, and when its time is over, instead of showing the generic "This link does not work" message.

## Invariants

- The page still never shows or stores the invite token, and still works without a login.
- A link that is invalid, used up, revoked, or belongs to an unavailable seller keeps showing the same "does not work" message. The opening time and the closed message only appear for a usable invite.
- The opening time is shown in the visitor's own time zone. A room that opens more than 10 minutes from now is not polled; the visitor is told to come back then. Within 10 minutes the page checks every 20 seconds, at most 30 times, like the waiting state.
- The page never starts a meeting. The teacher still has to start it inside the window.

## Integration guidance

The Shop API now returns `opensAt` on `bbbInviteAccess` and `joinBbbRoomAsAttendee`, and two new reasons, `NOT_OPEN_YET` and `CLOSED`. The state mapping lives in `src/features/bbb-join/invite-state.ts`. Downstream storefronts that use their own join page should handle the two reasons or they will show them as an unavailable link.

## Verification

- With a valid invite and a room window that starts in the future, confirm the "not open yet" message with the local time.
- After the window ends, confirm the "session has closed" message.
- With an unknown token, confirm the generic message is unchanged.
