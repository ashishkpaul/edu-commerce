# ADR-DRAFT-008 — BBB Administration, React Dashboard and PILOS Functional Reference

- **Status:** Accepted direction; page-level design and metrics remain implementation decisions.
- **Date:** 2 December 2026.
- **Decision owners:** Product / UX / Engineering / Operations.
- **Affected release:** 1.2.

## Context

PILOS provides a mature BigBlueButton administration experience with views for room descriptions, members, files, history, statistics, attendance, settings, room types, servers, server pools and running meetings. Saa9vi wants comparable operational clarity without adopting PILOS's Laravel/Vue stack, identity model, role model or runtime.

## Decision

1. Use Vendure's React Dashboard extension API via `defineDashboardExtension()` for BBB workspaces. Do not use legacy Angular `AdminUiExtension` APIs.
2. Use three views/workspaces:
   - Portal Operations Console;
   - Seller Channel Administration;
   - Restricted Moderator/Trainer Workspace.
3. Attendees receive a meeting-specific join experience only; no Admin Dashboard access.
4. Portal Operations manages global servers/pools/room types, running meetings, callbacks, reconciliation, recording incidents, support diagnostics and audit under explicit custom permissions.
5. Seller Channel Administrators manage only their Channel's rooms, members/moderators, files, sessions, attendance, grant state and eligible recording controls.
6. Restricted Trainers see assigned rooms/sessions and only the operations required to conduct them. A room/session assignment is an additional object-level check; a Role alone does not grant access to all rooms.
7. `SuperAdmin` remains break-glass authority, not a routine Portal Operations or Support role.
8. Dashboard navigation visibility is a UX convenience. Every API resolver/service independently checks custom permission and resource Channel ownership.
9. Dashboard APIs use server-side pagination, filtering/sorting, explicit stale-data states, optimistic concurrency and audited high-impact actions.
10. PILOS is a functional/UI reference only. Do not make PILOS a runtime dependency or copy code/assets/text without a deliberate license/compliance review.

## Dashboard extension points

Use the exact extension API supported by the installed Vendure version. The intended categories are:

- `navSections` for sidebar sections;
- `routes` and `navMenuItem` for route/menu integration;
- `pageBlocks` for page/detail/list additions;
- `actionBarItems` for contextual actions;
- `alerts` and `widgets` for operational alerts/KPIs;
- `dataTables`, `detailForms`, `customFormComponents` for table/form extension.

Do not assume property signatures remain identical across Vendure versions; verify against the repository lockfile.

## PILOS feature adaptation

| PILOS capability | Saa9vi adaptation |
|---|---|
| Room description/settings | Channel-owned BbbRoom detail and policy-aware settings |
| Room members | Channel-scoped moderator assignment and permitted attendee invitations |
| Room files | Private BbbRoomAsset storage, malware scan, signed BBB fetch URL |
| Room history | BbbMeeting history and server/recording state |
| Room stats/attendance | Separate Moderator and Attendee metrics, intervals, CSV exports |
| Room types | Platform-defined BbbRoomType defaults/enforced settings |
| Servers/pools | Portal-managed BbbServer/BbbServerPool, health, capacity, drain |
| Running meetings | Portal-wide operational monitor and seller Channel-filtered view |
| User/Role management | Native Vendure Administrator/Role/Channel; no parallel PILOS users/roles |
| Streaming | Deferred; separate media infrastructure, capacity and consent design required |

## Alternatives considered

- **Deploy PILOS as Saa9vi's BBB UI/runtime:** rejected for the baseline; it introduces a second application stack and identity/authorization surface.
- **Copy PILOS's account/role model:** rejected; Vendure is the identity and permission system.
- **Use Angular Admin UI extensions:** rejected for a modern React Dashboard deployment.
- **Expose all controls to seller Administrators:** rejected; global infrastructure actions remain portal-only.
- **Add live streaming in Release 1.2 because PILOS supports it:** deferred; requires a separate product and media architecture decision.

## Consequences

- Saa9vi builds a coherent operator UX within Vendure rather than maintaining a parallel administration product.
- The plugin must expose stable, permission-protected GraphQL/service contracts.
- Operational pages must communicate sample freshness and distinguish live BBB observations from persisted historical facts.
- File/recording actions require asset authorization, privacy, retention and audit controls.

## Open gates

- Exact Dashboard extension API/version compatibility.
- Trainer identity model if trainers should not receive any Vendure Administrator access.
- Room asset storage limits, retention and approved MIME types.
- Metrics sample retention, SLOs and export requirements.
- Whether future streaming is a product requirement.
