---
type: minor
areas:
  - bbb-join
  - platform.next
  - tooling
---

## Intent

Add a public page at `/bbb/join/<token>` where a person invited to a seller's one-to-one live session enters a display name and joins, without an account.

## Invariants

- The page works without a login and never shows or stores the invite token; the route is not indexed and sends no `Referer`.
- The page only talks to the Shop API through the `bbbInviteAccess` query and the `joinBbbRoomAsAttendee` mutation, both through Server Actions that forward the visitor's address.
- A link that is invalid, used up, revoked, or belongs to an unavailable seller shows the same message.
- While the teacher has not started, the page checks again every 20 seconds, at most 30 times.
- Only an `http` or `https` address returned by the server is ever opened.

## Integration guidance

The feature is self-contained in `src/features/bbb-join` with a thin route shim under `src/app/[locale]/bbb/join/[token]`. Downstream storefronts that do not run the marketplace server can leave it out. Copy and styling are plain English like the seller verification pages and can be localized later.

## Verification

- Open the page with an unknown token and confirm the "This link does not work" message.
- With a valid invite and no running meeting, confirm the waiting message; start the meeting and confirm the name form appears without a reload.
- Submit a one-character name and confirm it is refused; submit a valid name and confirm the browser opens the BigBlueButton session.
