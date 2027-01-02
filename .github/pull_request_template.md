<!-- Keep this short and factual. No secrets, tokens or personal data in this description. -->

## What and why

## Scope

- [ ] Documentation only
- [ ] Test only
- [ ] Application code (needs an approved plan; link it)

## Governing records

ADRs, decisions and plan documents this change touches, with their status (a Proposed ADR or a plan does not authorise code). Open gates:

## What already existed

Existing code, helpers and tests searched for before adding new ones:

## Tests

- Reused existing tests:
- New tests:
- Commands run, by whom, and results (CI runs only typecheck, default tests and `build:server`; PostgreSQL and e2e specs skip there, so list what you ran yourself):
- Not run or skipped, and why (a skipped test is not a pass):

## Not authorised by this PR

Confirm what this PR does not authorise (payment implementation, Finance and Legal approvals, production release, anything gated by an open decision):

## Safety checklist

- [ ] No secrets, tokens or personal data in the diff or this description
- [ ] New environment variables declared in `environment.d.ts`, `vendure-config.ts` and `docs/ops/RUNBOOK.md`
- [ ] No hand-edited migration or generated GraphQL files
- [ ] New GraphQL operations have success and denial tests
- [ ] Vendure behaviour checked against the installed version (3.9.0)
- [ ] Related PRs checked for merged or conflicting changes

## Owner questions

Decisions this PR needs from the owner (the owner merges):
