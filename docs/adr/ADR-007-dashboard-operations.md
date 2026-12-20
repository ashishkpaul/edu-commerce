# ADR-007 — Dashboard Operations and PILOS Reference

**Status:** Accepted  
**Date:** 2 December 2026  
**Owners:** Product / UX / Engineering / Operations  
**Releases:** 1.2

---

## Context

PILOS provides mature BBB administration with rooms, members, files, history, attendance, servers, pools. Saa9vi wants comparable UX without adopting PILOS's Laravel/Vue stack or identity model.

---

## Decision

1. Use Vendure React Dashboard extension API (`defineDashboardExtension()`)
2. Do not use legacy Angular `AdminUiExtension` APIs
3. Three workspaces:
   - Portal Operations Console
   - Seller Channel Administration
   - Restricted Trainer Workspace
4. Attendees: join token only; no Admin Dashboard access
5. Portal Operations: global servers/pools/room types, running meetings, callbacks, diagnostics, audit
6. Seller Channel Admin: own rooms, members, files, sessions, attendance, grants, recordings
7. Restricted Trainer: assigned rooms/sessions only; Role + assignment check
8. SuperAdmin: break-glass only; not routine operations
9. Dashboard visibility is UX; every resolver enforces permission + Channel ownership
10. PILOS is functional/UI reference only — not runtime dependency
11. Portal revenue administration (rate card, per-seller fee overrides, reach and ads, hosting bindings, statements, ledger) is a Dashboard section behind `ManagePortalRevenue` / `ReadPortalRevenue`, never granted to seller Roles (ADR-014 §7)

### Extension points

Verify against installed Vendure version:
- `routes` (each route may carry a `navMenuItem`), `navSections`, `pageBlocks`, `actionBarItems`
- `alerts`, `widgets`, `dataTables`, `detailForms`, `customFormComponents`
- also available (checked against Vendure `master`): `login` (`beforeForm`/`afterForm` components), `historyEntries`, `insights`, `toolbarItems`, `customProviders`

### PILOS adaptation

| PILOS | Saa9vi |
|---|---|
| Room settings | Channel-owned BbbRoom detail |
| Members | Channel-scoped moderators |
| Files | Private BbbRoomAsset, malware scan, signed URL |
| History | BbbMeeting history, server/recording state |
| Stats/attendance | Separate moderator/attendee metrics, CSV |
| Servers/pools | Portal-managed with health, drain |
| Running meetings | Portal-wide monitor + Channel-filtered view |
| Users/roles | Native Vendure Administrator/Role/Channel |

---

## Alternatives considered

- **Deploy PILOS as BBB UI:** rejected — second stack and identity surface
- **Copy PILOS account/role model:** rejected — Vendure is identity system
- **Angular Admin UI extensions:** rejected — React Dashboard is modern approach
- **All controls to seller admins:** rejected — global infrastructure is portal-only
- **Streaming in 1.2:** deferred — separate media architecture required

---

## Consequences

- Coherent operator UX within Vendure
- Plugin exposes permission-protected GraphQL/service contracts
- Operational pages communicate sample freshness
- File/recording actions need authorization, retention, audit

---

## Amendment — 18 December 2026 (DEC-080)

Release 1.0 builds two of the three workspaces, using one set of pages that changes with the Channel:

| | Platform (Default Channel) | Seller Channel |
|---|---|---|
| Free rooms | every Channel's room, filters, audited allowance correction (`ManageBbbAllowance`) | "Your free room": state, today and month use, how long a new meeting could run |
| Meetings | every Channel, server, tries, last problem | "Your meetings": this Channel only, no server or technical error text |
| Servers | list, add, edit, enable, replace secret (`ReadBbbServers`, `ManageBbbServers`) | not available (menu hidden, resolvers `FORBIDDEN`) |
| Permission | portal Roles | seller owner Role holds `ReadBbbRooms` only |

A suspended seller has no BBB access in the Dashboard because suspension already detaches its Roles and deletes its sessions (DEC-083); BBB adds no Role handling of its own, but the join and meeting-start paths check the seller's status in the service layer.

Task 14.4 adds a Meeting card to the seller's free room: Start meeting, Join meeting and Create invite link, shown only with `ManageBbbRoom` on a seller Channel (DEC-084). The Dashboard only displays what the server's access policy returns; the platform view never shows it.

Enforcement is in the resolvers and services (`BbbScopeService`), never only in the menu. A seller's own Channel is always used; a Channel id sent by the client is ignored. The Restricted Trainer workspace (item 7) is not built: only an owner Role exists. In 1.0 a trainer would see the same read-only card and own meetings; description, history, attendance and statistics are 1.1.

## Amendment — 20 December 2026 (DEC-092)

The Dashboard changes Channel without reloading the browser page: it swaps the Channel token, which every API call reads at the moment it is sent, and refetches its own queries. A Dashboard page that reads or changes Channel-scoped data therefore starts over when the active Channel changes (data, view scope, open dialogs, unsaved form values), and an action that acts on "the active Channel's seller" refuses to run if the Channel it was loaded for is no longer the one API calls go to. Global data (the seller category taxonomy) and global configuration are not bound to the Channel. The server is unchanged and remains the only authority: it derives the Channel from its own request context and checks ownership, and a Channel id sent by the client is never authorisation. The rule is in `AGENTS.md`.

---

## Open gates

- Exact Dashboard extension API version compatibility
- Trainer identity model if no Administrator access
- Room asset limits, retention, MIME allowlist
- Metrics retention, SLOs, export requirements
- Future streaming requirement
