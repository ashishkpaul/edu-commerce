# Local review-context script: plan (step 2 of the AI review context work)

**Status:** Plan with P1 to P5 resolved by the owner on 29 Dec 2026 (section 9). Documentation only. **No script, workflow or application code is written or authorised by this document, and merging it is not approval to build anything.** The owner approved the idea of a **local-only** script on 28 Dec 2026, to be planned after the pre-review procedure merged (PR #110, merged). Building it needs a separate explicit implementation approval. No GitHub Action and no external AI reviewer is in scope.

## 1. Purpose

[`AGENTS.md`](../../AGENTS.md) "Before you review" and the PR template ask a reviewer to find the governing records, what already exists, the reused versus new tests, the open gates and the hard-rule risks. Today that is manual and easy to skip. The script prints that context for a branch so a human or an AI reviewer starts from facts instead of memory. It prepares a review; it does not review, approve or change anything.

## 2. Design rules

1. **Local and offline.** Runs on the reviewer's machine against the git checkout. No network, no GitHub API, no tokens, no secrets, no AI call. (A PR's title, body and comments are untrusted text; the script never reads them, so it cannot carry prompt injection into a reviewer. The reviewer reads the PR separately.)
2. **Read-only.** Prints to stdout (Markdown by default, `--json` optional). Writes no file unless the user redirects output. It never runs tests, builds or git write commands.
3. **Deterministic and explainable.** Every line of output names its source (a map entry, a grep, a file). No guessing by keywords: the path-to-records link is a hand-kept map.
4. **No new runtime dependency.** Plain Node (the repo's supported range) with built-ins only, so there is nothing to install and no supply-chain surface. JSON for the map, because the Node standard library parses it.
5. **Never print secret values.** The safety scan reports file, line and rule name only.
6. **A hint, not a gate.** It must not block a PR or claim completeness. Its output ends with what it could not check.

## 3. Interface

```
node scripts/review-context.mjs [--base origin/main] [--json]
```
Optionally exposed as `npm run review:context` at the repo root (open point P2). `--base` defaults to `origin/main`; the changed set is `git diff --name-status <base>...HEAD`, plus uncommitted changes marked as such.

## 4. Output (in the order of "Before you review")

| Section | Content | Source |
|---|---|---|
| 1. Changed files | Added, modified, deleted, renamed; grouped by area | `git diff` |
| 2. Governing records | ADRs, decisions, plans and `AGENTS.md` sections the changed paths map to, each with its **status line** (for example "Proposed", "Accepted", "Not authorised") | map plus the status line read from each file |
| 3. Open gates and restrictions | Lines in those records that say "Not authorised", "no code authorised", "Proposed", "Open:", "on hold", with file and line | grep of the mapped records |
| 4. What already exists | Existing source in the same folders, and the **existing specs** for the changed code | map entries, sibling `test/` folders, specs that import a changed module |
| 5. Tests: reused, new, uncovered | Specs the diff touches (new or changed), specs found for the changed code that the diff leaves alone (candidates to reuse or run), and changed source files with no spec found | derived from 4 |
| 6. Vendure facts | The pinned `@vendure/*` version and the source paths to check for the mapped areas (from the map), as reading hints | `package.json`, map |
| 7. Hard-rule tripwires | Rule hits in the **added** lines, file and line only (list below) | regex scan |
| 8. Not checked | What the script cannot see: runtime behaviour, PR text, test results, whether a listed spec is relevant | fixed text plus detected gaps |

**Tripwires (from `AGENTS.md`), all on added lines only:** `synchronize: true`; `process.env` in plugin runtime code (outside configuration); a hand-edited existing migration (modified, not added) or a modified generated GraphQL file; a new `process.env.X` name not present in `environment.d.ts`; a file added under `src/test-harness` imported from non-test code; text shaped like a key or token (only the rule name and location are printed); a changed `.env*` file; a change to `AGENTS.md`, `docs/adr`, the decision register or `.github` (flagged as governance changes that need the owner).

## 5. The map

`docs/governance/review-context-map.json`, hand-kept, one entry per area:

```
{ "area": "...", "paths": ["glob", ...], "records": ["docs/adr/ADR-0xx-....md", "DEC-0xx", ...],
  "agentsSections": ["Tenancy and security", ...], "tests": ["glob of specs worth running", ...],
  "vendureSource": ["packages/core/src/...", ...], "gated": "one line, or null" }
```

**Initial entries proposed** (to be verified against the files when built, not facts yet): `plugins/seller-marketplace/**` (ADR-001, ADR-011, ADR-021, ADR-022, ADR-023; its e2e suites); `plugins/fulfilment-dispatch/**` and `fulfilment-contracts` (ADR-017, ADR-020, DEC-101, the dispatch foundation plan; gated: no code authorised beyond the owner's approved scope); `plugins/razorpay-commerce/**` (payments gate: DEC-099, DEC-100, "Payment implementation: Not authorised"); `plugins/bigbluebutton/**` (ADR-005, ADR-006); `plugins/buyer-engagement/**` (ADR-004); `apps/storefront/**` (ADR-013, ADR-021); `apps/server/src/migrations/**` (AGENTS.md Migrations; generated only); `docs/adr/**`, `docs/governance/**` (owner approval); `src/test-harness/**` (test-only import rule). The gate text is copied from the register, not invented.

**Keeping the map honest** (otherwise it rots):
- A **default-suite spec** (offline, fast) fails if a map entry's path glob matches no file, if a referenced ADR or plan file does not exist, or if a `DEC-` id is not in the register.
- The script lists **unmapped changed paths** in its output ("no governing record mapped; add one or confirm none applies"), so a gap is visible on the next run rather than hidden.
- The map is a governance file: changing it is a documentation PR the owner reviews.

## 6. Test discovery, precisely

1. Specs in `test/` folders next to or under the changed path.
2. Any spec under `apps/**/test*` that imports a changed module (static `git grep` on the module's relative path or basename; reports it as a candidate, not a proof).
3. Specs the map lists for the area (for example the fulfilment regression suite for dispatch work).
4. A changed source file with none of the above is printed as **uncovered** with the plain statement that the script found no spec, not that none exists.

It never decides a test is sufficient; it supplies the "reused or new, and what is skipped" starting list for the PR template. PostgreSQL migration specs that need a variable are listed with the variable name so the reviewer can see a skip would apply.

## 7. Tests for the script itself (once built)

Fixtures under a temp git repository created by the test: a changed path maps to the expected records; unmapped path is reported; a tripwire fixture produces a hit without printing the value; no network call is made (asserted by running with the network unavailable); output is stable (golden file) for a fixed fixture; the map-validity spec above. All offline, in the default suite.

## 8. Stages (each needs its own approval)

| Stage | Content | Authorisation |
|---|---|---|
| S2-1 | Map file, schema, map-validity spec | **Approved by the owner on 30 Dec 2026**, scoped to the map, its schema and the map-validity spec only (no script core, network, dependency or GitHub Action); built in its own draft PR |
| S2-2 | Script core: changed files, records and statuses, gates, existing tests | After S2-1 |
| S2-3 | Tripwires and the "not checked" section | After S2-2 |
| S2-4 | One line each in `AGENTS.md` and the PR template pointing to the script, and the `npm run review:context` shortcut | After S2-3 |

A GitHub Action or external AI reviewer is **not** a stage. If ever wanted it needs its own plan covering secrets, cost, untrusted PR text and permissions.

## 9. Owner decisions (29 Dec 2026)

- **P1.** The script is `scripts/review-context.mjs` at the repository root.
- **P2.** An `npm run review:context` shortcut is added at the root, alongside running the script directly with Node. (It is added in S2-4, not before.)
- **P3.** The map is `docs/governance/review-context-map.json`: explicit, structured, and covered by the default-suite validation spec in section 5.
- **P4.** Storefront tripwires are included, but **only rules grounded in existing ADRs, decisions and documented invariants** (for example the `apps/storefront/AGENTS.md` restore rule and the ADR-021 login-before-checkout guard). No generic or invented checks, and no expansion of the initial scope.
- **P5.** The map is **owner-reviewed governance metadata**: a change to a mapping is reviewed like other governance changes and states its rationale in the PR.

**Output label (owner, 29 Dec 2026).** The script's output states at the top and bottom that it is **review context, not proof of compliance**. An unmapped path, an empty gate list or the absence of a tripwire hit must never be read as approval.

**S2-1 approval (owner, 30 Dec 2026).** Approved as scoped in section 8. One refinement made while building it: `vendureSource` entries are paths inside the installed packages (for example `@vendure/core/dist/...`, relative to `node_modules`), not paths in the upstream repository, so the map-validity spec can check that each one exists offline. S2-2, S2-3 and S2-4 remain separately gated.

**Authorisation structure.** Merging this plan is a documentation approval only. The four stages stay independently gated: the owner approves S2-1 (map and its validation spec) explicitly, and only then is S2-1 built; S2-2, S2-3 and S2-4 each need their own review and explicit approval, and approval of one stage does not authorise the next. No GitHub Action, external AI reviewer, network access or new dependency is authorised.
