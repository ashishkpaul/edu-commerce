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

## Open gates

- Exact Dashboard extension API version compatibility
- Trainer identity model if no Administrator access
- Room asset limits, retention, MIME allowlist
- Metrics retention, SLOs, export requirements
- Future streaming requirement
