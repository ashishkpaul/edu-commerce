# Baseline Changelog

## 1.0 — 2 December 2026

Created a fresh documentation/ADR baseline from the uploaded *Unified Production Plan v1.1* and the user's previously agreed Saa9vi architecture decisions.

Included:
- canonical unified architecture;
- Releases 1.0–1.2 scope baseline;
- decision register with accepted, conditional and open items;
- nine focused ADR drafts using temporary identifiers pending repository ADR index review;
- explicit note to supersede the historical fixed monthly subscription decision (ADR-058) without rewriting history.

Clarifications included:
- `ChannelAware` is not treated as a complete security boundary;
- `SuperAdmin` is break-glass only; portal operations/support use explicit permissions;
- Option B platform purchase identity remains conditional on the spike;
- `ServiceEnquiry` is canonical;
- digital downloads are separate from live sessions and no LMS is introduced;
- recording is disabled for the whole meeting if an ineligible/minor attendee participates;
- Dashboard extension API names must be verified against the pinned Vendure version;
- visual prototype remains optional and non-production.

No source code, Git branch, pull request or GitHub repository was changed.
