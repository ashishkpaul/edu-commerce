# ADR-010 — Admin Social Login for Sellers (Post-Provision Only)

**Status:** Accepted as a design (amended 12 December 2026: token and identifier hardening, spike evidence; DEC-065). **Not built:** no social-login code exists yet, and `GOOGLE_OAUTH_CLIENT_ID` is a planned variable (RUNBOOK)  
**Date:** 5 December 2026  
**Owners:** Product / Security / Architecture  
**Releases:** 1.0+ (lands after onboarding Phase 2)  
**Amends:** ADR-008 (login method only; registration/verification unchanged)  
**Supersedes:** the "deferred SSO" stance in DEC-025

---

## Context

Sellers are auto-provisioned after email-OTP verification (ADR-008). Once an account exists, its identity is already proven, so the *login* method can be strengthened without re-opening the registration abuse surface: a reputable-provider social login adds provider-side 2FA and removes a dashboard password to phish.

Vendure's `AuthenticationStrategy` interface works for the Admin API the same way as the Shop API (see [Auth](https://docs.vendure.io/current/framework/core-concepts/auth/)): the strategy defines an input type, `authenticate(ctx, data)` runs on the Admin API's `authenticate` mutation, and returning a `User` establishes the admin session. A functional reference implementation exists in the owner's `buylits-stagging-fresh` workspace (`src/plugins/admin-social-auth`) — studied for logic, not copied.

**Key logic from the reference (adapt, do not copy):**

- Google Identity Services renders the button on a custom login page and returns a `credentialJWT` (ID token).
- The strategy verifies the ID token server-side against the configured client ID (`google-auth-library` `verifyIdToken`, audience check), then extracts the email.
- The email is matched against existing Administrators; zero or multiple matches → reject.
- First successful login persists an `ExternalAuthenticationMethod` (strategy + external identifier) on the user, enabling later logins.
- A custom login page is served and posts the credential to the Admin API.

---

## Decision

1. **Social login is a login method only.** It never registers, provisions, or verifies a seller. Registration stays email-OTP + disposable-domain blocklist + auto-provision (ADR-008, DEC-017–019, DEC-024).
2. **Providers: Google first; Microsoft later.** Provider list is configurable via `vendure-config.ts` → plugin `.init()` options (never env reads inside plugin code, per AGENTS.md).
3. **Authorization rules, in order:**
   - ID token verifies against the configured client ID; email extracted.
   - Exactly one Administrator exists with that email; otherwise reject (no account creation, log the attempt).
   - That Administrator's seller application is `PROVISIONED` and the seller Channel is `ACTIVE`. `SUSPENDED`/`REJECTED` sellers are rejected at login (extends ADR-008 §4 enforcement to the login boundary).
   - The token's `email_verified` claim is true, and the email is compared case-insensitively (amended 12 Dec 2026).
   - Only then: if no existing `ExternalAuthenticationMethod` for this strategy, link it (audited); return the user. The first login is matched by email; the link stores Google's stable `sub` as the external identifier and later logins match on `sub`, so a changed or reassigned email cannot take over a seller account (amended 12 Dec 2026). Core's `ExternalAuthenticationService` offers `findAdministratorUser` and `createAdministratorAndUser` but no helper that links an *existing* Administrator, so the strategy creates the `ExternalAuthenticationMethod` row itself.
4. **Native password login remains available.** The strategy is *appended* to `adminAuthenticationStrategy`, not replacing it. (The reference resets the array to social-only — we do not.)
5. **Login UI:** use the React Dashboard login-page customization extension point (present since Vendure 3.8.2; confirm on the installed 3.9.0), adding a "Sign in with Google" button that posts `credentialJWT` to the Admin API `authenticate` mutation. A custom Nest controller serving HTML (as in the reference) is the fallback only if the extension point cannot host the Google Identity Services script. **Spike first** (evidence added 12 Dec 2026: Pinelab's `vendure-plugin-admin-social-auth` 2.4.2 does exactly this, with `defineDashboardExtension({ login: { afterForm } })`, the Dashboard `api.mutate` call and a reload to `/dashboard`, on Vendure 3.x; still to be proven on 3.8.2)**:** the Dashboard's own auth provider signs in with the `login(username, password)` mutation, and the `login` extension offers only `beforeForm`/`afterForm` slots. A component there must call `authenticate` itself and then make the Dashboard pick up the new session (for example a reload), which has to be proven.
6. **Config:** `GOOGLE_OAUTH_CLIENT_ID` read in `vendure-config.ts`, passed via `AdminSocialAuthPlugin.init({ google: { oAuthClientId } })`. Enabled in production only (`IS_DEV` guard, as the reference does).
7. Rate-limit the social `authenticate` mutation per IP, same policy as native login failures.

---

## Alternatives considered

- **SSO at registration/verification:** rejected (ADR-008) — a free provider account would bypass email-OTP abuse controls.
- **Consumer-provider allowlist on registration email:** rejected (DEC-024) — blocks business custom domains.
- **Replace native login entirely (reference behavior):** rejected — sellers without a linked provider must still be able to log in.
- **Keycloak/enterprise IdP:** rejected — internal staff SSO tool, not seller-facing.

---

## Consequences

- `User` records gain an `ExternalAuthenticationMethod` link on first social login (built-in entity; no custom schema).
- Dashboard login page carries a UI extension; Admin API gains the `google` input type on `authenticate`.
- If a seller changes their provider email, they fall back to password login until re-linked — acceptable.
- Multiple Administrators sharing one email must be prevented at provisioning (unique email), or social login for that address is disabled — the "exactly one" rule handles it safely.

---

## Validation

- SSO login succeeds for a provisioned, ACTIVE seller; no new Administrator is created.
- Rejected for: unknown email, duplicate admin email, non-provisioned application, SUSPENDED seller, invalid/unverified token.
- First login links the method; second login matches it (idempotent linking).
- Native password login still works after linking; both methods rate-limited.
