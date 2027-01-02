# AI-Assisted Implementation Guide

Step-by-step instructions for completing the seller-onboarding tasks (Phases 1–3) with AI coding agents (Kiro, Claude Code, Copilot Workspace, Cursor, etc.).

Grounded in [Vendure's AI-assisted development guide](https://docs.vendure.io/current/framework/developer-guide/ai-assisted-development.md): agents read `AGENTS.md` first, use non-interactive `npx vendure add` scaffolding, never read env vars in plugin code, and always pass `RequestContext` to services.

---

## Current implementation status (updated 16 Dec 2026; the first two bullets are the 6 Dec Phase 2 baseline, later work is in the bullets and task notes below)

Core Phase 2 seller onboarding (`ADR-008`) and production hardening (`Phase 3` code controls) are **implemented and verified**:
- **Implemented:** `SellerApplication` + partial unique active email index (`1796500000000-seller-application-hardening.ts`), `startSellerApplication` / `verifySellerApplicationOtp` / `resendSellerApplicationOtp` / `sellerApplicationStatus`, encrypted OTP emails (`SellerApplicationOtpHandler` + `SellerApplicationOtpEvent`), single-transaction `SellerProvisioningService.provisionFromApplication()`, storefront flow (`apps/storefront/src/features/seller-registration/` at `/[locale]/become-a-seller`, `/[locale]/verify-otp`, `/[locale]/seller-welcome`), hourly `applicationExpiryScheduledTask`, `HardenPlugin` + strict prod startup guard in `vendure-config.ts`, `SellerProvisionedHandler`, `LoginAttemptSecuritySubscriber`, and `36` passing unit/security tests.
- **Security refinements over original task templates:** password is collected at `verifySellerApplicationOtp` (not `startSellerApplication`) to prevent pre-hijack and validate via `DefaultPasswordValidationStrategy`; public status/verify/resend mutations authenticate via an opaque 256-bit `publicToken` stored in an `httpOnly` cookie instead of numeric `applicationId`; failed OTP attempts persist outside `@Transaction()` rollback via `rawConnection.transaction`; legacy `registerMarketplaceSeller`/`verifySellerEmailToken` are disabled by default (`enableLegacySellerRegistration: false`).
- **Proposed or only partly built (16 Dec 2026):** ADR-012 seller categories (Phase 4, partly built), ADR-011 physical goods (Phase 5, classification, readiness policy and seller-scoped shipping exist in code while the ADR is still Proposed), ADR-013 storefront deployment (Phase 6: the checkout strategies and guard exist, host resolution and the storefront work do not), ADR-014 optional portal revenue services (Phase 7), ADR-015 seller compliance and operational standards (Phase 8) and ADR-016 delivery promise (Phase 9). ADR-018 platform delivery fees (deferred) is Proposed and authorises nothing. ADR-014, ADR-015, ADR-016 and ADR-017 (Phase 10) are Accepted as directions: shadow-mode, flag-off and read-only work may start; anything that charges sellers, nets fees or enforces tax rules waits for the Legal/Finance gates in each ADR. ADR-013 is Accepted as a direction (marketplace cart/checkout through `OrderSellerStrategy`, optional seller storefronts) but its marketplace payment design is an open gate; ADR-011 and ADR-012 are still Proposed and do not authorise coding. Phase 6 is a prerequisite for Phase 5.
- **Phases 12 to 14 (drafted 11 Dec 2026; built since):** Phase 12 Razorpay payments, Phase 13 buyer engagement (Favorites 14 Dec, Reviews 15 Dec, prepaid attendance and refund rule 16 Dec, DEC-076) and Phase 14 BBB free room (Tasks 14.1 to 14.3 and the portal Dashboard pages built 16 and 17 Dec, DEC-077, DEC-078 and DEC-079; the seller's own free-room and meetings view 18 Dec, DEC-080; access policy, start, join and invite 19 Dec, DEC-084; Task 14.5, completion, end callback and reconciliation, 19 Dec, DEC-085). They carry the rules picked from the `saa9vi.com` reference plugins (PLUGIN-ROADMAP §3.2 to §3.4); 12.5, 12.6 and 13.4 wait for their open gates. **Phase 12 status (13 Dec 2026, DEC-069):** `RazorpayCommercePlugin` exists in code; Tasks 12.1 to 12.4 and 11.2 (inbox recovery) are implemented and tested, 12.5 and 12.6 stay gated (see the status notes under each task).
- **Job queue (13 Dec 2026, DEC-068):** BullMQ is wired (Task 11.1), see its status note.
- **Remaining:** Free trial BBB room provisioning inside `provisionFromApplication` (with `BigBlueButtonPlugin`), superadmin `deleteSeller` + UI quota controls (`Task 2.7`), `AdminSocialAuthPlugin` (`Task 2.9`), and Cloudflare WAF deployment (`Task 3.3`).

---

## 0. Rules for every AI session

1. **Feed context.** Before starting a task, give the agent:
   - `AGENTS.md` (auto-read in this repo)
   - The relevant ADR: `docs/adr/ADR-008-seller-onboarding-auto-provision.md`, `ADR-009-seller-lifecycle-notifications.md`
   - The flow: `docs/architecture/flows/seller-onboarding.md`
2. **One task per session.** Small, reviewable diffs. Do not ask for multiple features at once.
3. **Plan first.** Instruct: "Do not change code until I approve your plan" for anything touching provisioning or auth.
4. **Scaffold, don't hand-write boilerplate.** Use:
   ```bash
   npx vendure add -s <ServiceName> --selected-plugin SellerMarketplacePlugin
   npx vendure add -j SellerMarketplacePlugin --name send-seller-otp --selected-service <ServiceName>
   ```
5. **Validate after every task:**
   ```bash
   npm run build          # backend + storefront build
   npx vitest run --project server   # targeted tests, if present
   curl http://localhost:3000/health
   ```
6. **Reference docs by URL**, not by memory: pass `https://docs.vendure.io/llms.txt` links for the exact behavior of the installed version, currently 3.9.0 (the agent should pin to the lockfile version).
7. **Env vars:** read in `vendure-config.ts`, pass into plugins via `.init()` options. Never `process.env` inside plugin code.
8. **Reference projects are study only.** `saa9vi.com`, `buylits`, `driver-micro-services` and the Pinelab plugins may be read to learn a rule; write the rule into an ADR or the roadmap and implement it here with its own tests. Never copy files or paste their code into a prompt (PLUGIN-ROADMAP §3.8).
9. **Vendure first.** Before proposing custom Vendure code, follow `docs/testing/VENDURE-PLUGIN-TESTING.md` §1: check the installed 3.9.0 source and docs, prefer native capability, configuration or a documented extension point, prove behaviour that matters with an automated test, and record the gap. A build passing is not proof. The agent owns test-data creation and execution; the repository owner is not asked to run GraphQL or curl steps by hand.
10. **No secrets in prompts.** Never paste real channel tokens, Twilio/Razorpay keys, or passwords into the chat. Use placeholders.
11. **Sequencing.** For a multi-PR workstream follow `AGENTS.md` "Engineering direction and authorisation": one completion criterion, one ordered roadmap, and each open item classified (owner gate, engineering dependency, design decision, pilot gate, completed proof).

---

## Phase 1 — Stabilize what exists

### Task 1.1: Verify the email-verification fixes on a clean DB

**Prompt template:**

> Read `docs/adr/ADR-008-seller-onboarding-auto-provision.md` §2 (email OTP rules). The current implementation (provision-then-verify) is being replaced in Phase 2, but its email/token fixes must still be validated. Write a step-by-step manual test script I can run: fresh dev DB (`npx vendure dev --reset` style or documented DB reset), register a seller through the storefront, receive the verification email via the dev mailbox, click the link, confirm status transition. Include curl commands for each Shop API mutation and the expected JSON at each step. Do not modify any code.

**Acceptance:** script exists in `docs/testing/`; run passes end-to-end once.

### Task 1.2: Close public /mailbox access and set env

**Prompt template:**

> The dev email viewer (EmailPlugin dev mailbox at /mailbox) must not be publicly reachable in production. Review `apps/server/src/vendure-config.ts` and the EmailPlugin init. Propose the minimal change: mailbox enabled only when `process.env.NODE_ENV !== 'production'`, or route blocked at the Cloudflare tunnel. Also verify `STOREFRONT_URL` and `SELLER_NOTIFICATION_RECIPIENTS` are read in config and documented in `docs/ops/RUNBOOK.md`. Show me the diff before applying.

**Acceptance:** `/mailbox` returns 404/403 in production mode; runbook updated.

### Task 1.3: Retire the review email path (dead code)

**Prompt template:**

> Per `docs/adr/ADR-009-seller-lifecycle-notifications.md`: the `seller-review-required` handler, its template, and `SELLER_REVIEW_RECIPIENTS` are retired. But do NOT delete yet — Phase 2 will replace them. Instead: (a) list every reference to the review handler/template/env var with file:line, (b) confirm nothing else depends on them. Output a removal checklist to `docs/ops/RUNBOOK.md` (already drafted) and a migration note. No code changes this task.

**Acceptance:** dependency inventory produced; no broken references.

---

## Phase 2 — Verify-then-provision restructure

Work through these tasks **in order**; each builds on the previous.

### Task 2.1: `SellerApplication` entity + repository

**Prompt template:**

> Scaffold a new entity `SellerApplication` in the SellerMarketplacePlugin (`apps/server/src/plugins/seller-marketplace/`). Fields: businessName, email (unique per active application), phone (nullable, not verified), passwordHash, otpHash, otpExpiresAt, otpAttempts, otpSentAt, status enum (PENDING_OTP, EMAIL_VERIFIED, PROVISIONED, EXPIRED, REJECTED), provisionedChannelId (nullable), timestamps, audit fields. Use `npx vendure add` where possible. Migration via TypeORM (no synchronize). Register the entity in the plugin. Do not add GraphQL resolvers yet. Follow the AGENTS.md rules: RequestContext usage, no env reads in plugin code. Build must pass.

**Acceptance:** entity + migration compile; `npm run build` green.

### Task 2.2: Shop API mutations with rate limiting

**Prompt template:**

> Extend the SellerMarketplacePlugin shop API (per `docs/architecture/flows/seller-onboarding.md`): mutations `startSellerApplication(input: {businessName, email, phone, password, captchaToken})`, `verifySellerApplicationOtp(code)`, `resendSellerApplicationOtp()`, and query `sellerApplicationStatus`. Rules from ADR-008 §2–3, in this order: (1) verify the reCAPTCHA v3 token server-side against Google siteverify using RECAPTCHA_SECRET_KEY (read in vendure-config, passed via plugin init) — reject below the minimum score (configurable, default 0.5); the token is an input field of this mutation, NEVER a standalone public verify mutation; (2) reject applications from disposable email domains (maintained blocklist constant, e.g. mailinator/tempmail/10minutemail; custom domains allowed — no provider allowlist, per DEC-024); (3) OTP 6-digit, hashed (never stored plaintext), 10-minute expiry, max 5 wrong attempts, 60-second resend cooldown, new OTP invalidates old. Rate limit per IP and per email — reuse the existing MarketplaceRateLimitGuard (edge rate limiting via Cloudflare is separate, DEC-028). `verifySellerApplicationOtp` must ONLY transition status to EMAIL_VERIFIED in this task; provisioning comes in task 2.4. Pass RequestContext to services. Add unit tests for state transitions, captcha rejection (invalid/low-score), disposable-domain rejection, and rate limits.

**Acceptance:** mutations work via curl; tests cover expiry/attempt/cooldown paths.

### Task 2.3: OTP email handler (worker)

**Prompt template:**

> Create `seller-otp.handler.ts` in `apps/server/src/email/handlers/marketplace/seller/`, following the existing `seller-email-verification.handler.ts` pattern: token decrypted in the email worker; raw OTP only in the email payload; template in `apps/server/static/email/templates/seller-otp/`. Wire it to a `SendSellerOtpEvent` dispatched from task 2.2 via the Job Queue (ctx.serialize() for the job data — never a raw RequestContext). Include the delivery logger (ofType(EmailSendEvent)) in success/error output. Provide the Handlebars template with the existing header/footer partials, using `recipientEmail` and `currentYear` footer vars.

**Acceptance:** OTP email arrives in the dev mailbox; logger shows success events.

### Task 2.4: Auto-provision transaction

**Prompt template:**

> Implement the provisioning transaction per ADR-008 §5. When `verifySellerApplicationOtp` succeeds, run ONE transaction that creates: Seller, Channel (token, currency INR, defaultLanguage), Channel-scoped seller-owner Role (least privilege), Administrator with the application's passwordHash (enforce unique admin email — see ADR-010 note), ShippingMethod, StockLocation, and the free trial room (45 min/day, record=false, per ADR-005; its quotas are read from the admin settings store, not hardcoded). Reuse the existing `SellerProvisioningService` (it already creates these — re-order so it is called only after verification, and remove its provision-first flow from `registerSeller`). On success: application → PROVISIONED, store provisionedChannelId, emit `SellerProvisionedEvent` (public event contract, per ADR-009). On any failure: full rollback, status stays EMAIL_VERIFIED, error logged. Handle the duplicate-email race (two applications verifying concurrently). Tests: transaction rollback path, all seven entities exist after success, admin emails unique.

**Acceptance:** E2E — application → OTP → all seven entities in one transaction; rollback test.

### Task 2.5: Storefront application pages

**Prompt template:**

> Build `apps/storefront/src/features/seller-application/` per `docs/storefront/ROUTES.md`: graphql.ts (mutations from task 2.2), actions/ (start-application.ts, verify-otp.ts, resend-otp.ts), routes/ (apply, verify, status pages). Wire `src/app/[locale]/sell/apply|verify|status/page.tsx` re-exports. The apply page loads the reCAPTCHA v3 script with the site key (NEXT_PUBLIC_RECAPTCHA_SITE_KEY) and obtains a token for the `start_seller_application` action, sending it as `captchaToken`. The verify page is an OTP entry form (6-digit input, resend with countdown). Follow the existing `seller-verification` feature's structure exactly. After the code: run codegen if the project uses graphql codegen, then `npm run build`.

**Acceptance:** a new seller can register and receive/enter OTP in the storefront; build green.

### Task 2.6: Retire the old flow + ADR-009 handler

**Prompt template:**

> Now execute the removal checklist from task 1.3: delete `seller-review-required` handler + template + `SELLER_REVIEW_RECIPIENTS`; delete the old provision-first `registerSeller` path and `/[locale]/verify-email` seller pages. Then create `seller-provisioned.handler.ts` per ADR-009: triggered by `SellerProvisionedEvent`, sends "New seller provisioned: {businessName}, {email}, Channel: {code}" to `SELLER_NOTIFICATION_RECIPIENTS` (read in vendure-config.ts, passed via plugin init). Add suspend/reactivate lifecycle emails driven by admin actions; delete = audit record only. Update `docs/ops/RUNBOOK.md` env table if the variable list changed. Build + tests must pass.

**Acceptance:** no references to the old flow; provisioning email arrives.

### Task 2.7: Admin suspend/delete (superadmin dashboard)

**Prompt template:**

> Add seller lifecycle admin operations per ADR-008 §4: suspend (set seller/Channel SUSPENDED, blocks listings/payments/BBB), reactivate, delete (with confirmation, removes or soft-deletes Channel, Administrator, Role, ShippingMethod, StockLocation and dependent data, audit trail of actor/timestamp/reason/previous state). Also add the superadmin quota-settings surface per ADR-005: trial-room daily duration, monthly trial budget, max BBB rooms per seller account, preview cap — persisted via the Vendure settings store, changed through the Admin API with an explicit permission (new PermissionDefinition), every change audited, and enforced server-side wherever quotas apply. Extend the Admin API in SellerMarketplacePlugin with explicit permissions (e.g. SuspendSeller / DeleteSeller / ManageQuotaSettings), and a React Dashboard extension (defineDashboardExtension) with actionBarItems on the seller/channel detail page and a settings page for the quotas. Enforce permission + Channel ownership in every resolver, not just UI visibility. Per ADR-001: test isolation from Default Channel and across two seller channels.

**Acceptance:** suspend blocks the seller's Shop API operations; delete removes all entities; audit rows written; quota changes take effect without redeploy and are audited.

### Task 2.8: Expired-application purge job

**Prompt template:**

> Add a Scheduler job (Vendure Scheduler module) purging SellerApplications in EXPIRED status older than N days (env-configured via vendure-config, e.g. PURGE_AFTER_DAYS=30 default), plus an expiry check that transitions PENDING_OTP → EXPIRED when otpExpiresAt passes. Job must be idempotent and log counts. Never touch PROVISIONED applications.

**Acceptance:** expired applications purged; provisioned untouched; rerun is a no-op.

### Task 2.9: Admin social login for sellers (ADR-010 — after 2.4 is stable)

**Prompt template:**

> Read `docs/adr/ADR-010-admin-social-login.md` and the Vendure Auth core concept (https://docs.vendure.io/current/framework/core-concepts/auth/). Implement an `AdminSocialAuthPlugin` in `apps/server/src/plugins/admin-social-auth/` following the AuthenticationStrategy pattern: a `GoogleAuthStrategy` whose `defineInputType` adds a `GoogleAuthInput { credentialJWT }` to the Admin API `authenticate` mutation; `authenticate(ctx, data)` verifies the Google ID token server-side against the configured client ID (google-auth-library verifyIdToken with audience check), extracts the email, then enforces in order: (1) exactly one Administrator with that email — zero or multiple rejects; (2) that Administrator's seller application is PROVISIONED and the Channel is ACTIVE — SUSPENDED/REJECTED sellers rejected; (3) if no ExternalAuthenticationMethod for this strategy, link it (audited) and return the user; otherwise match it. Never create an Administrator. APPEND the strategy to authOptions.adminAuthenticationStrategy — do not clear the native strategy. Configure via AdminSocialAuthPlugin.init({ google: { oAuthClientId } }) with GOOGLE_OAUTH_CLIENT_ID read in vendure-config.ts, enabled only when the env var is set. Add the "Sign in with Google" button via the React Dashboard login-page customization extension point; if the extension point cannot host the Google Identity Services script, serve a login page from a plugin controller as fallback. Rate-limit the mutation per IP. Reference implementation exists at /mnt/256G/projects/vendure/dev/version-3.x/buylits-stagging-fresh/src/plugins/admin-social-auth — study its logic, do NOT copy code. Also require `email_verified` true, compare emails case-insensitively and store Google's `sub` as the external identifier after the first link (ADR-010, PLUGIN-ROADMAP §3.8 rules A2 to A5). Tests: happy path (provisioned ACTIVE seller), unknown email, duplicate admin email, suspended seller, invalid token, unverified email, changed email with the same `sub`, idempotent re-linking, native login still works.

**Acceptance:** all ADR-010 validation scenarios pass; native login unaffected; no new Administrator ever created via social auth.

---

## Phase 3 — Hardening

### Task 3.1: Resolve boot-log warnings

**Prompt template:**

> The Vendure boot log shows hardening warnings: CORS reflects any origin, CSRF disabled, default superadmin credentials. Review `apps/server/src/vendure-config.ts` and apply: CORS allow-list (storefront + dashboard origins only), CSRF protection appropriate for the Next.js storefront, and document superadmin password rotation (do not put the new password in code or chat). Cite the exact 3.8.2 config options from docs.vendure.io. Show diff before applying.

### Task 3.2: Production email transport

**Prompt template:**

> Email currently uses the dev transport. Configure production SMTP (or provider) via EmailPlugin transport in vendure-config.ts, env-driven, with the dev mailbox still available in non-production. Add a health-check curl for send capability and a runbook entry.

### Task 3.3: Cloudflare WAF + edge rate limiting (DEC-028)

**Prompt template:**

> This is a Cloudflare dashboard/configuration task, not code. Produce a step-by-step runbook section for `docs/ops/RUNBOOK.md`: enable the WAF (OWASP managed ruleset) on the `core.saa9vi.com` zone, then define per-route rate-limiting rules — tightest on `POST /shop-api` onboarding mutations (startSellerApplication/verifySellerApplicationOtp/resendSellerApplicationOtp), tight on auth mutations (login/authenticate), looser on general Shop API reads and the storefront. Include thresholds (start conservative, e.g. 5/min onboarding per IP), action (managed challenge vs block), logging/analytics to review weekly, and a rollback note. Also document tuning the reCAPTCHA min-score based on observed scores after launch. No code changes.

**Acceptance:** runbook section complete; WAF enabled in staging-equivalent first; onboarding still passes its E2E test through the tunnel.

---

## Phase 4 — Seller categories (ADR-012) — only after ADR-012 is Accepted

> **Status (12 Dec 2026):** tasks 4.1 to 4.4 exist in code on `main` (written before acceptance), and 4.5 propagation is now the nightly `seller-marketplace-reconcile-seller-categories` task plus the `reconcileSellerCategoryChannels` admin mutation. Not built: §9 `SellerCategoryFacetRule`, seed categories, an event-driven propagation job. Treat further Phase 4 work as gated on the ADR-012 acceptance decision.

Order matters: **4.1 must land before 4.4**, otherwise sellers would receive write access to shared master Facets/Collections.

### Task 4.1: Narrow the seller-owner Role

> Per ADR-012 §6, remove `CreateCatalog`, `UpdateCatalog`, `DeleteCatalog`, `CreateCollection`, `UpdateCollection`, `DeleteCollection`, `CreateFacet`, `UpdateFacet` from `SELLER_OWNER_BASE_PERMISSIONS` in `seller-provisioning.service.ts`; keep `ReadCatalog`, `ReadCollection`, `ReadFacet` and the granular Product/Asset permissions. Add an idempotent reconcile task that updates already-provisioned `seller-owner-*` Roles through `RoleService.update`. Do not edit the database by hand.

**Acceptance:** permission test asserting the effective union for an Administrator with the seller Role; a seller can create/update/delete own Products, variants, option groups and assets; `createFacet`, `updateFacet`, `createCollection`, `updateCollection` are Forbidden.

### Task 4.2: `SellerCategory` entity and admin management

> Add `SellerCategory` (code, name, description, position, active, `allowedClassifications`, ManyToMany `Collection` and `Facet`) to SellerMarketplacePlugin, a `ManageSellerCategories` permission, and superadmin Admin API CRUD with validation that linked entities exist. Generate the migration with `npx vendure migrate -g seller-category`, then run it with `-r`. Never hand-write migrations.

### Task 4.3: Registration input and storefront

> Add `categoryCodes` to `SellerApplication`, `StartSellerApplicationInput` and a public `sellerCategories` query; validate server-side against active categories (1..`maxSellerCategories`); overwrite codes on application re-use. Add the multi-select to `/[locale]/become-a-seller`. No Collection/Facet IDs in browser code.

### Task 4.4: Provisioning step

> In `provisionFromApplication`, inside the existing transaction after the Channel exists, call `FacetService.assignFacetsToChannel` then `CollectionService.assignCollectionsToChannel` (ancestors first) for the selected categories; write `Seller.customFields.categoryCodes`; add assigned IDs to the audit payload. Verify (do not assume) that the collection-filter job is enqueued only after commit.

**Acceptance:** E2E — apply with a category → OTP → seller Channel contains the Facets (with all values) and Collections; default Channel still contains them; a missing master entity rolls back to `PROVISIONING_FAILED` with no leftovers.

### Task 4.5: Propagation and admin change

> Implement `SellerCategoryService.syncChannel(channelId)`, `PropagateSellerCategoryJob`, a nightly reconcile scheduled task, and `updateSellerCategories(sellerId, categoryCodes)` (superadmin). Removal must refuse while Products use the entity.

**Acceptance:** a FacetValue added to an assigned Facet is absent from the seller Channel until sync runs, then present; drift is reported.

## Phase 5 — Physical goods (ADR-011) — only after ADR-011 is Accepted

### Task 5.1: Seller-Channel checkout in the storefront — *superseded by Phase 6 (ADR-013)*

> Not implemented as originally written. Marketplace checkout stays in the Default Channel and the seller Channel comes from `OrderSellerStrategy` (ADR-013 §1, §3); optional seller storefronts select it by **host** (ADR-013 §6). There is no per-product token resolution. Implement Phase 6 (Task 6.0 and 6.1–6.5) first; Phase 5 depends on it.

### Task 5.2: Classification and validator

> Add `PHYSICAL_GOODS` to `ServiceClassification` and `SHIPPED` to `DeliveryMode`. Enforce the ADR-011 §1 matrix in `ServiceProductValidator`/`ServiceListingPolicy`; fail closed on a missing classification for new listings; require `trackInventory = TRUE` on goods variants; reject classifications not allowed by the seller's categories.

### Task 5.3: Readiness and seller settings

> Add `shipFromPostalCode` and `shippingConfiguredAt` Seller custom fields and `SellerReadinessPolicy.canListPhysicalGoods` (ADR-011 §9). Generate the migration with the CLI.

### Task 5.4: Seller-scoped shipping eligibility

> Add `seller-scoped-shipping-eligibility` (`ShippingEligibilityChecker`; uses the `method` argument; eligible when the method's seller Channel matches at least one line's `sellerChannelId`, ADR-013 §4) and attach it to provisioned seller ShippingMethods, which must be assigned to both the Default Channel and the seller Channel. Test on a single-seller order and on a mixed aggregate.

### Task 5.5: Payment boundary, fulfillment, review eligibility

> Extend the aggregate-level payment boundary (ADR-013 §5; do not replace it): require a shipping line and `canListPhysicalGoods` when a `PHYSICAL_GOODS` line exists. Configure `arrangingPaymentRequiresShipping: false` only together with that guard. Use native `manual-fulfillment` with `trackingCode`; make review eligibility depend on per-line `Delivered` FulfillmentLine quantity coverage on the seller Order (ADR-004, ADR-011 §7). `MixedFulfillmentPlugin` was deleted (DEC-064); do not recreate a second classification axis.

## Phase 6 — Storefront deployment and Channel resolution (ADR-013) — only after ADR-013 is Accepted

Do **not** implement per-product seller-token resolution on the marketplace storefront (the earlier Task 5.1 idea). Marketplace checkout stays in the Default Channel (Task 6.0); only optional seller storefronts use host-based Channel selection (Tasks 6.1–6.5).

### Task 6.0: Marketplace aggregate checkout (ADR-013 §1–§5, §8; gate M-CHECKOUT)

> Build only after the marketplace payment design gate is closed. Implement `MvOrderSellerStrategy` (`setOrderLineSellerChannel` returns the seller Channel; `splitOrder` returns `SplitOrderContents[]`; `afterSellerOrdersCreated` for seller settlement), `SellerScopedShippingEligibilityChecker`, `SellerShippingLineAssignmentStrategy`, a Default Channel marketplace `PaymentMethod`, an aggregate-level payment boundary evaluated per seller group **before** payment, a `StockAllocationStrategy` that allocates once, and the aggregate/seller state roll-up decided in ADR-013 §8. Relax `SingleSellerOrderInterceptor` for the Default Channel. Core's `OrderSplitter` creates the seller Orders after payment; do not try to create them yourself. Verify the interface against the installed Vendure 3.8.2 types first.

**Acceptance:** the ADR-013 M-CHECKOUT list passes, including: no charge when any seller group fails the boundary; stock allocated once per unit; seller ShippingMethods assigned to both Channels.

### Task 6.1: Mode, host resolver and fail-closed `api.ts`

> In `apps/storefront`, add `STOREFRONT_MODE` (`marketplace` | `seller`) and a server-only `resolveSellerHost()` that loads `SELLER_HOST_MAP_FILE` and implements the ADR-013 §2 normalisation (trusted `X-Forwarded-Host`, lowercase, strip port and trailing dot, IDN→ASCII, reject IP literals/empty/over-length, exact match only). In `src/platform/vendure/api.ts`: remove both `channelToken || VENDURE_CHANNEL_TOKEN` fallbacks, make `channelToken` required (throw) in seller mode, drop `NEXT_PUBLIC_VENDURE_CHANNEL_TOKEN`, and make `upload-avatar-action.ts` use the same resolver. Unknown/disabled host → 404 with **no** Vendure call; suspended seller → "store unavailable".

**Acceptance:** unit tests for normalisation and mapping (case, port, trailing dot, IDN, look-alike, IP, empty); a test proving no HTTP request is made for an unmapped host; no code path sends an empty token.

### Task 6.2: Strip client-supplied Channel tokens; remove raw gateway paths

> Strip `vendure-token` headers and `?vendure-token=` query parameters from browser-originated traffic before forwarding (Vendure reads the query parameter first — verified in `request-context.service.ts`). Make the `next.config.ts` rewrites mode-aware: none in seller mode; remove `/admin-api`, `/dashboard`, `/mailbox`, `/graphiql` in production; keep `/shop-api` for marketplace only if a browser use is verified.

**Acceptance:** requests with a spoofed token still run in the mapped Channel; the removed paths return 404 on seller hosts.

### Task 6.3: Cache partitioning

> Pass `channelCode` (resolved outside the cached scope) as an explicit argument to every `'use cache'` function, including `getActiveChannel()`. Prefix tags `ch:<channelCode>:`. Make `platform/revalidation/handler.ts` Channel-aware (expand tags with that Channel's currencies and locales, not the Default Channel's) and have the Vendure-side webhook send the Channel. Ensure seller-host route output is keyed by host/Channel (host-keyed rewrite segment or dynamic rendering). Public catalogue reads send no session token.

**Acceptance:** two seller hosts requesting the same path never share a cache entry; revalidating seller A leaves seller B's entries untouched.

### Task 6.4: Cookies, hand-off and email links

> Harden `auth-token.ts` (`httpOnly`, `secure` in production, `sameSite=lax`, no `Domain`, `__Host-` prefix where possible). On the marketplace, keep Default Channel cart/checkout (Task 6.0) and send no per-product Channel token. Make customer-facing email links (verification, password reset, order) use the originating storefront base URL instead of the single `STOREFRONT_URL`; verify the EmailPlugin wiring against Vendure's docs before implementing.

### Task 6.5: Release gate G-STORE test suite

> Implement the ADR-013 validation list (hostname mapping, cache isolation, cart/session) as automated tests where possible and a staging checklist for the rest. It must run in CI before any seller host is enabled.

### Task 6.6: Edge runbook

> Produce the Nginx and Cloudflare configuration and the operator procedures in `docs/ops/RUNBOOK.md` (header handling, blocked paths, host-map change procedure, custom-domain TLS). This is configuration/ops work, not application code.

## Phase 7 — Optional portal revenue services (ADR-014) — direction accepted; charging waits for the ADR-014 gates

> Every service ships behind a runtime flag, off by default. Order of work follows ADR-014 §8. Verify Vendure interfaces against the installed 3.9.0 types first.

### Task 7.1: Foundation
`PortalServicesPlugin` with `PortalPrice`, `SellerPriceOverride`, append-only `SellerLedgerEntry` (unique `idempotencyKey`), `SellerInvoice`, `PortalEntitlement`; permissions `ManagePortalRevenue`/`ReadPortalRevenue`; Super Admin Dashboard section (ADR-007). Migrations via `npx vendure migrate` only. **Acceptance:** all flags off changes nothing; duplicate keys are no-ops.

### Task 7.2: Purchases and entitlements
Separate billing flow in a platform-owned billing Channel (not the marketplace cart; run the Architecture spike first) paid with the platform Razorpay merchant; entitlement issued by a `FulfillmentHandler` (units and validity days as arguments), once per OrderLine, auto-fulfilled on `PaymentSettled`. Blocked until the billing-flow spike (ADR-014 §1) is done.

### Task 7.3: BBB monthly (ADR-014 §2)
Extension-on-repurchase rule, renewal reminder, rate-card pricing. No auto-renewal.

### Task 7.4: Per-order seller fee (ADR-014 §3)
Fee mode setting `SHADOW | NETTED | INVOICED`, start in `SHADOW`. Ledger entry `ORDER_FEE:<sellerOrderId>` written idempotently by a job, with a nightly reconcile. `NETTED` (only after Finance/Legal approval): negative fixed `Surcharge` on the split seller Order inside `afterSellerOrdersCreated`, adjustments re-applied before the seller payment; the hook must be retryable and never deduct twice. Never add a `Surcharge` to a buyer-paid Order. `INVOICED`: monthly invoice, listing hold only.

### Task 7.5: Hosting plans (ADR-014 §5)
`SellerHostBinding`, DNS TXT verification, generated host map, certificate allow-list callback, expiry and grace. Requires ADR-013 seller-host work and G-STORE.

### Task 7.6: Reach and ads (ADR-014 §4, amended by ADR-015 §3)
Depends on Phase 8 tasks 8.1 and 8.3 (pin-code data and service areas). In steps: (1) `marketplaceSearch` (Elasticsearch community plugin if adopted, else private `reach` Facet tokens) using `isServiceable`; seller-edit rejection in `ServiceListingPolicy`; enforcement via `OrderInterceptor` (add and adjust) plus an `OrderProcess` guard; (2) paid reach as extra-pincode packs and district/state/national scopes; (3) campaigns with fixed capped boost levels and placements, active only from a settled payment, scoped reindex; (4) budget/CPC only through a new ADR. No coordinates or geocoding. Verify the Elasticsearch plugin API against the installed version first. Needs its own pilot.

## Phase 8 — Seller compliance and operational standards (ADR-015) — direction accepted; enforcement waits for the ADR-015 gates

> Everything ships in shadow or warn-only mode first. Tax rules, invoicing and thresholds are Finance/Legal/Product decisions: do not hard-code numbers. Migrations via `npx vendure migrate` only.

### Task 8.1: Pin-code reference data
`PincodeRegion` entity and an admin import job; ship-from pincode validation against it. **Acceptance:** unknown pincodes rejected; sellers cannot write the table.

### Task 8.2: Seller tax profile
`SellerTaxProfile` (PAN/GSTIN encrypted, masked, never logged), declaration mutation, Super Admin review queue (ADR-007), permissions `ManageSellerCompliance`/`ReadSellerCompliance`; extend `SellerReadinessPolicy.canListPhysicalGoods`; exempt marker on `TaxCategory`; `ServiceListingPolicy` rules by status. Warn-only first. **Acceptance:** sellers cannot write status or verification fields.

### Task 8.3: Service areas and `isServiceable`
`SellerServiceArea`, free allowance and entitlement-driven scopes, audited and rate-limited changes, deterministic reduction on entitlement expiry; one `isServiceable` function used by search, `OrderInterceptor`, the `ArrangingPayment` guard and the shipping checker. **Acceptance:** discovery/checkout parity property test.

### Task 8.4: Reliability events and metrics
`SellerOrderEvent`, reason-coded seller-cancel mutation plus `OrderProcess` guard, nightly `ScheduledTask` snapshots, reminders, bulk stock update and pause-listing in the seller Dashboard, "Seller standards" screen. Late dispatch is measured against `promisedDispatchBy` (Task 9.2). Thresholds start at 2% warn and 5% restrict after a 60-day shadow period. Shadow mode only.

### Task 8.5: Enforcement switch-on
Enable tax rules and the consequence ladder only after the shadow review is signed off by Product/Legal.

### Task 8.6: Seller sales register and inventory export (draft)
Seller Dashboard report page and a strategy-based export (rules E1 to E5, PLUGIN-ROADMAP §3.8): one row per seller-Order line for the sales register; an inventory movement ledger per variant and StockLocation. Custom permission, request-Channel only, paged reads, capped date range, large exports queued to the private bucket (ADR-019), audit row per export, no buyer phone or full address by default. Tax columns wait for ADR-015. **Acceptance:** a seller cannot export another Channel's rows; aggregate Orders never appear; an export larger than one page completes.

### Task 8.7: Low-stock alerts (draft)
Edge-triggered `StockDroppedBelowThreshold` event from allocation and negative-adjustment stock movements through a queued job, per-variant threshold with a per-seller default from the settings store, Channel-scoped Dashboard widget with a short cache cleared on stock movements, email to the seller's Administrator (rules M1 to M5). Start only after the ADR-013 §8 stock-allocation point is decided. **Acceptance:** one alert per threshold crossing, none for untracked variants, none for sales.

## Phase 9 — Delivery promise (ADR-016) — direction accepted

> Display-only first: label the estimate "Estimated" and attach no consequence until Phase 8 metrics are reviewed. Bounds and day counts are Product/Operations decisions: do not hard-code them.

### Task 9.1: Calculator, bounds and estimate
`seller-delivery-estimate-calculator` (arguments `rate`, `includesTax`, `taxRate`, min/max days per zone, `cutoffTime`, `weeklyOffDays`, `closedDates`); update seller shipping-method provisioning to use it; Super Admin bounds settings; the pure `estimateDelivery` function with clamping; `estimatedDelivery` Shop query; estimate in `ShippingMethodQuote.metadata`. **Acceptance:** clamping and cut-off tests, one function for page/cart/checkout.

### Task 9.2: Binding promise
Compute at `ArrangingPayment` from the shipping-address pincode, store as `deliveryPromises` on the aggregate, copy to seller Orders at split (`promisedDispatchBy`, `promisedDeliveryFrom/To`, `deliveryZone`, `estimateModelVersion`); reminders at 50% and 90%. **Acceptance:** stored promise unchanged by later seller edits.

### Task 9.3: Later providers (separate ADR)
`DeliveryPromiseProvider` interface only; courier and platform-driver providers are not built until their own ADR.

## Phase 10 — Automated fulfilment integration (ADR-017) — Accepted as a direction

> Rails and the local-hub pilot may be built behind flags, using the defaults in ADR-017 section 8. Dispatch code goes in `apps/server/src/plugins/fulfilment-dispatch/`; `SellerPickupProfile` stays in `seller-marketplace` and shared events in a dependency-free `fulfilment-contracts` (ADR-020). Plugin order and blockers: [PLUGIN-ROADMAP.md](PLUGIN-ROADMAP.md). No delivery fee or payout code at all: that is ADR-018 and is deferred until Finance and Legal answer the sign-off pack.

### Task 10.1: Pickup profile and handler rails
> **Status (12 Dec 2026, DEC-067):** the `SellerPickupProfile` part is built (entity, `SellerPickupProfileService`, Admin API `mySellerPickupProfile` / `upsertMySellerPickupProfile` / `setMySellerPickupCoordinates`, dashboard page, permission `ManageSellerPickupProfile` in the seller-owner Role, migration `…-seller-category-and-pickup-profile`). Still open: the `PincodeRegion` cross-check of pincode and state (ADR-015), the recipient-phone guard and the `DispatchProvider` rails.

`SellerPickupProfile` (validated pincode, required unique `stockLocationId` linking it to the seller's StockLocation, derived `shipFromPostalCode`), required recipient phone in the ADR-013 §5 guard, `DispatchProvider` interface with the `manual` provider re-implemented behind it, provider `FulfillmentHandler` with the eligibility guard (handlers are global and sellers hold `UpdateOrder`), `DispatchRequest`, dispatch job. **Acceptance:** guard rejections make no external call; retried jobs are idempotent; a profile without a StockLocation cannot enable a lane; a failed dispatch publishes `DispatchFailedEvent` and a private note with no personal data (PLUGIN-ROADMAP §3.8 rules Q1 to Q6).

### Task 10.2: Inbound inbox and transitions
Authenticated endpoint (raw-body HMAC, timestamp window), idempotent inbox `(provider, externalEventId)`, worker calling `transitionFulfillmentToState`, `onFulfillmentTransition` veto of manual `Shipped`/`Delivered` on provider lanes, Fulfillment custom fields `dispatchStatus` and `deliveryEvidence`. **Acceptance:** duplicate and out-of-order events never regress state.

### Task 10.3: Local-hub pilot (flagged)
Follow ADR-017 section 8 exactly: `DispatchZoneConfig` (zone, provider, enabled, acceptance window, max attempts) with a kill switch; `DeliveryHandoverCode` (secure generation at `Shipped`, encrypted at rest, keyed hash to the driver service, never returned to the rider app, locked for 15 minutes after 5 wrong attempts); cancel-Fulfillment-then-`cancelDispatch` sequence and blocked cancellation once `Shipped`; quarantine of late events; recipient phone visible only between `ACCEPTED` and a terminal status; seller GPS on the pickup profile and an optional buyer pin from the PWA (stored only in the purgeable `DeliveryDropPin` record, section 8.4); pilot zone as a pincode allowlist with `maxDistanceKm`; 5 code attempts. Still needs the driver-service amendment (its own repo), a geocoding provider with suitable terms and a pilot zone. **Acceptance:** the rider-facing API never returns the code or its hash; geocoded drop-offs only warn on proximity; disabling the zone stops new dispatches and leaves in-flight ones running.

## Phase 11 — Production runtime infrastructure (ADR-019) — Accepted as a direction

> Must be done before the first production launch and before ADR-017 dispatch, handover-code and webhook jobs go live. Hosting choices are Operations' (ADR-019 Open gates); code can use the compose Redis and a MinIO-style local bucket meanwhile.

### Task 11.1: BullMQ job queue
> **Status (13 Dec 2026, DEC-068):** implemented in `apps/server/src/infrastructure/job-queue.config.ts`. Open: a CI workflow that runs the Redis integration spec (basic CI now exists but has no Redis or PostgreSQL service), the production cutover drain (ADR-019 §1.8), and a full server-plus-worker boot against real Redis and PostgreSQL.

Add `bullmq` and `@vendure/job-queue-plugin`; in production replace `DefaultJobQueuePlugin` with `BullMQJobQueuePlugin` (connection from env, `prefix`, per-queue `setRetries`, `removeOnComplete` 24 h, `removeOnFail` 7 days); keep the default queue only when `APP_ENV=dev` with no Redis; extend `validateRequiredProdEnv()`; run integration tests against Redis in CI. **Acceptance:** startup fails in production without Redis; a killed-and-restarted Redis loses no database-backed work; stored job data holds ids only.

### Task 11.2: Reconciliation task
> **Status (13 Dec 2026, DEC-069):** built for the Razorpay webhook inbox only: `razorpay-webhook-inbox-recovery` (every minute, no overlap) calls `RazorpayWebhookService.reconcileInbox()`, which re-enqueues PENDING rows past their retry backoff and PROCESSING rows whose lease expired, oldest first, 100 per run. Open: the same task for ADR-017 dispatch requests and the inbound fulfilment inbox, which do not exist yet.

A scheduled task that re-enqueues database rows still `QUEUED` or unprocessed past a threshold (dispatch requests, inbound inbox). **Acceptance:** no duplicate rider or consignment after a Redis loss.

### Task 11.3: S3-compatible asset storage
> **Plan approved 21 Dec 2026 (DEC-096). PR A (storage, validation, fake-S3 tests) and PR B (live check script, copy/verify/pull tool, [ops/ASSET-STORAGE.md](../ops/ASSET-STORAGE.md)) are built; the live OCI check, the copy and the cutover are owner-run and not done yet.** Provider OCI Object Storage, Mumbai; private bucket; assets served through Vendure's `/assets` route; native `configureS3AssetStorage`, no custom plugin. **PR A:** add `@aws-sdk/client-s3` and `@aws-sdk/lib-storage` to `apps/server`; validate the `S3_*` variables in `infrastructure/production-env.ts` (HTTPS endpoint, explicit path-style value, errors name variables, never values); a small factory for the `AssetServerPlugin` options (development keeps local disk, production never falls back to it, `APP_ENV` stays the switch, one plugin registration, asset naming untouched); declare the variables in `environment.d.ts`, read them in `vendure-config.ts`, document them in the RUNBOOK; tests against an in-process fake S3 server; `tsc`, build and the full suite. **PR B:** a script the owner runs on the host against a **separate OCI test bucket** (`HeadBucket` with the intended least-privilege credential, put, get, head, delete, content type and metadata, a multipart upload through the same `lib-storage` Vendure uses, a denied permission and a missing bucket; prints pass or fail only, never a secret), plus the copy (exact keys, counts, sizes, checksums), cutover, rollback and credential-rotation documentation, and the Cloudflare cache rules for `/assets` (cache hits, invalidation, content types, and no route to the bucket that bypasses Vendure). Facts checked in the installed 3.9.0 source: `HeadBucket` failure leads to a `CreateBucket` attempt that only logs, so create the bucket separately and give the credential no bucket-creation rights; the resized-image cache stays in a disposable local `cache` folder under `assetUploadDir`; the strategy keeps handling of legacy (Windows style) keys, so verify existing identifiers before the copy. **Out of scope:** image optimisation, identifier changes, migrating production assets, changing production credentials, any production cutover. Credentials go only into the server environment, never into a conversation or a commit.
Add `@aws-sdk/client-s3` and `@aws-sdk/lib-storage`; `storageStrategyFactory: configureS3AssetStorage(...)` in production; require the `S3_*` variables in `validateRequiredProdEnv()`; no silent local fallback outside dev. **Acceptance:** upload, read-back through `ASSET_URL_PREFIX` and delete work; the credential cannot create a bucket.

### Task 11.4: Scale-out prerequisites (only before a second server instance)
`RedisCachePlugin`, Redis-backed rate-limit counters, the Channel-cache delay decision, and the scheduler confirmation. Check each against the Vendure reference first (ADR-019 §3).

### Task 11.5: Application alert routing (draft)
A small event-to-notifier service (or the Pinelab `alerting` plugin if the owner decides to install it, PLUGIN-ROADMAP §3.8): rules declared in `vendure-config.ts` that subscribe to plugin domain events, one queued job per notifier, webhook and email notifiers with a request timeout, deduplication marked only after a successful send and kept in Redis or the database, event alerts only (no log rules), messages built from identifiers and reason codes, loaded in the server and the worker. **Acceptance:** a failed send is retried and not dropped as a duplicate; one outage produces one alert across two workers; no alert text contains an address, phone, token or coordinates; each alert in the catalogue has an owner and a runbook line.

## Phase 12 — Razorpay payments (ADR-013 §2, ADR-003, PLUGIN-ROADMAP §3.2) — draft; money paths wait for the marketplace payment gate

> Tasks 12.1 to 12.4 are plumbing and can start behind a flag with Razorpay test keys. 12.5 and 12.6 change who receives money and wait for the Finance/Legal gate in ADR-013 §8 and ARCHITECTURE §12. Rules P1 to P8 are in PLUGIN-ROADMAP §3.2; the `saa9vi.com` payments plugin is **study only**: read it, then write the code here. Do not copy files.

### Task 12.1: Plugin shell, handlers and credential store
> **Status (13 Dec 2026, DEC-069):** implemented and tested, including a test that handler metadata carries no credentials, signatures or buyer data, and tests that each handler declines the other flow's orders.

Scaffold `RazorpayCommercePlugin`; register a platform `MarketplacePaymentHandler` (Default Channel) and a per-Channel seller handler with `createPayment`, `settlePayment`, `cancelPayment` and `createRefund` stubs; add the `paymentPurpose` Order custom field; store gateway credentials AES-256-GCM encrypted with a `*_PREVIOUS` rotation key (read from env in `vendure-config.ts`, passed through `.init()`). **Acceptance:** each handler rejects an Order created for the other flow; a secret never appears in logs, errors or the GraphQL schema; rotation test decrypts with the previous key.

### Task 12.2: Create the gateway order (fail closed)
> **Status (13 Dec 2026, DEC-069):** implemented and tested: anonymous, other user's order, wrong Channel, wrong state, zero total and promotions each fail before credentials are read.

Shop mutation that creates the Razorpay order: authenticated user, Order in the request Channel, owned by the active user, state `ArrangingPayment`, total above zero, then decrypt secrets. Store the binding (`receipt` and `notes.vendureOrderCode`). **Acceptance:** tests for anonymous, other user's order, wrong Channel, wrong state, zero total, and cross-flow order; no secret read before the checks pass.

### Task 12.3: Verify and settle
> **Status (13 Dec 2026, DEC-069):** implemented and tested: forged signature, amount mismatch, currency mismatch, duplicate payment on another order, a payment that is not captured, and a provider outage (which propagates so a webhook retries). The handler maps a Declined result to Vendure's `Declined` and any other failure to `Error`; the service itself only returns Declined, and provider outages throw.

Re-read provider order and payment; require binding, exact amount and currency, status `captured` (capture an `authorized` payment first); verify the browser HMAC-SHA256 of `order_id|payment_id` in constant time; enforce global `transactionId` uniqueness. **Acceptance:** forged signature, amount mismatch, currency mismatch, replayed payment id on another Channel and double submit all fail; success path ends in a settled Vendure Payment exactly once.

### Task 12.4: Webhook inbox and worker
> **Status (13 Dec 2026, DEC-069):** implemented. Fixed in this pass: the lease claim now quotes `"leaseExpiresAt"` (unquoted camelCase columns fail on PostgreSQL); a failed handler leaves the row PENDING with its error and the recovery task retries it after a backoff (30 s doubling, capped at 1 h); a duplicate delivery of a PENDING or lease-expired row re-enqueues it; an enqueue failure after the row is saved no longer fails the webhook. Verified on PostgreSQL 16 for the claim and recovery queries. Open: a full run against real Redis plus a Razorpay sandbox webhook.

Route per ADR-019 §1: verify HMAC over raw bytes, require the provider event id, persist a Channel-aware immutable inbox row, enqueue its id only, return non-2xx if the write fails. Worker claims rows atomically with a lease, stops at a maximum attempt count with an operations alert, re-reads provider truth, settles through the 12.3 path. Create the worker `RequestContext` from the Channel **token string**. **Acceptance:** duplicate event, bad signature, lost queue entry (recovered by the Task 11.2 reconciliation) and crash mid-claim all leave one settlement or none.

### Task 12.5: Aggregate payment and per-seller transfers *(gated)*
> **Status (13 Dec 2026, DEC-069):** held. Code exists behind flags that default off (`enableRouteTransfers`, `enableAutoRefunds`), but nothing publishes `MarketplaceAggregateOrdersCreatedEvent` yet (`afterSellerOrdersCreated` only logs), so no transfer can start. Do not wire it until the Route spike (RAZORPAY-ROUTE-SPIKE.md) is run and its result is recorded in the register. Partial transfer failure isolation is covered by a unit test.

After `PaymentSettled` and the split (ADR-013 §3), create one Route transfer per seller Order; record a 0% commission line (ADR-002); handle one transfer failing while others succeed. **Start only when** the marketplace payment design gate is closed and recorded in the register.

### Task 12.6: Refunds and reconciliation *(gated)*
> **Status (13 Dec 2026, DEC-069):** held, with a known defect: the settlement reconciliation compares every settlement with all settled payments, so nearly every batch reports DRIFT and `matchedTransferCount` is the same for every batch. Do not rely on `RazorpayReconciliationDriftEvent` until the spike defines how a settlement maps to its payments and transfers; then rewrite the matching and test it. Nothing consumes the three Razorpay alert events yet (Task 11.5).

`createRefund` per seller Order reversing the buyer charge and the seller transfer together (ADR-013 §8); a scheduled reconciliation comparing provider settlements with ledger rows. **Start only when** 12.5 design is accepted.

## Phase 13 — Buyer engagement (ADR-004 amended 11 Dec 2026, PLUGIN-ROADMAP §3.3) — only after the ADR-004 open gates for the path you build

> Reviews are for **logged-in customers only**, on products and services. The `saa9vi.com` reviews plugin is **not used as is** and is study only. Do not accept order-level `Shipped` as evidence anywhere.

### Task 13.1: Favorites (the wishlist)
> **Status (14 Dec 2026, DEC-071):** implemented as `FavoritesPlugin` in `apps/server/src/plugins/buyer-engagement/favorites` with the CLI-generated migration `buyerEngagement`. Open: the storefront (heart button, favorites page, `favoriteProductIds` on listings) belongs to the storefront work; guest favorites and buyer notifications stay undecided. The favorite cap is checked before the insert, so concurrent adds from one Customer can exceed it by the number of simultaneous requests.
>
> No open gate: this task can start before Phase 6 and before Razorpay is live. Rules F1 to F9 are in PLUGIN-ROADMAP §3.3 (picked from the Vendure wishlist example, study only; DEC-070). It is the first task of the buyer-engagement area, so it also scaffolds `buyer-engagement/`; favorites and reviews are separate plugins (DEC-075).

Create `apps/server/src/plugins/buyer-engagement/favorites` (`FavoritesPlugin`; imports nothing from another custom plugin, including `ReviewsPlugin`). Entity `CustomerFavorite`, not Channel-aware, with scalar `customerId` and `productId` plus relations, a unique index on the pair and an index for listing by Customer and `createdAt`. Shop API only: `favorites(options)` (paged), `addFavorite(productId)` and `removeFavorite(productId)`, both idempotent; `@Allow(Permission.Authenticated)`, `@Transaction()` on the mutations, and the Customer resolved from `ctx.activeUserId`, never from an argument. A per-Customer cap comes from the plugin options (default 500), passed through `.init()` from `vendure-config.ts`. The list hides Products that are disabled, deleted or not visible in the active Channel without deleting the row. A subscriber removes a Customer's favorites on the Customer `deleted` event. Generate the migration with `npx vendure migrate -g buyer-engagement`; do not edit it. **Acceptance:** an anonymous call and a user with no Customer fail and write nothing; adding twice, and two concurrent adds, leave one row; another customer, every seller Role and the Admin API see none of it; a hidden Product is absent from the list but its row survives; the cap is enforced; deleting the Customer removes its favorites; no query or event exposes how many Customers saved a Product. Tests run against the generated migration on PostgreSQL, not only SQLite.

### Task 13.2: Review entity and logged-in mutations
> **Status (15 Dec 2026, DEC-072):** implemented as `ReviewsPlugin` in `apps/server/src/plugins/buyer-engagement/reviews` with the CLI-generated migration `buyer-engagement-reviews` (up, down, up and no drift checked on PostgreSQL 16). `ProductReview` is Channel-aware, assigned to its seller Channel and to the Default Channel; unique indexes on `orderLineId` and `serviceEnquiryId`; the Customer, Product and Channel are never inputs. Anonymous callers, users with no Customer, and a second review of one line all fail and write nothing (checked against a booted server, including 6 parallel submits that left exactly one row). Shop API: `productReviews`, `myProductReviews`, `reviewEligibility`, `submitProductReview`, `updateProductReview`, `deleteProductReview`, `reportProductReview`. Open: the storefront (review form, list, stars) belongs to the storefront work.

Channel-aware `ProductReview` (scalar `channelId` plus Channel relation, Channel derived server-side from the listing), unique index per eligible order line or completed enquiry, states `PENDING`, `APPROVED`, `REJECTED`, `REPORTED`. Mutations require an authenticated Customer; public queries return only approved reviews. **Acceptance:** an anonymous call, a user with no Customer, and a second review on the same line all fail and write nothing.

### Task 13.3: Goods eligibility
> **Status (16 Dec 2026, DEC-076):** the strategy is now `OrderLineEligibilityStrategy`: goods by delivery as below, prepaid services by attendance (`review_attendance_evidence`, migration `review-attendance-evidence`), and a fully refunded line is refused (`LINE_REFUNDED`).
>
> **Status (15 Dec 2026, DEC-072):** implemented as `FulfillmentBackedEligibilityStrategy` (now `OrderLineEligibilityStrategy`), returning a reason code per seller-Order line. **Deviation:** the `fulfilment-contracts` delivery-outcome event does not exist yet (ADR-020 is not built), so the strategy reads Vendure Fulfillments directly and reads `fulfillment.customFields.deliveryEvidence` only if that field exists. Without it a manual-lane Fulfillment counts as `SELLER_REPORTED` (accepted by ADR-017 section 5) and any other handler fails closed. When ADR-017 adds the field and the contract, switch the strategy to the contract and keep the same reason codes. Prepaid services and downloads are not reviewable by default; `REVIEWS_FULFILLMENT_BACKED_CLASSIFICATIONS` switches them on after the ADR-004 completion gate is decided.

Strategy returning `{ eligible, reasonCode }` per seller-Order line: payment settled, line not cancelled, full quantity covered by FulfillmentLines in `Delivered`, and evidence level at least the ADR-017 §5 minimum (`ADMIN_OVERRIDE` never). Reads the delivery-outcome event from `fulfilment-contracts`. **Acceptance:** partial delivery, `Shipped` only, cancelled line and manual-lane `SELLER_REPORTED` cases behave as ADR-004 and ADR-017 say.

### Task 13.4: Service and postpaid eligibility *(gated)*
> **Status (15 Dec 2026, DEC-072):** the postpaid **read side** is implemented ahead of this gate, because the seller plugin already implements the completion report, single-use token, dispute and `REVIEW_ELIGIBLE` status. `PostpaidEligibilityStrategy` reloads the `ServiceEnquiry` by entity name and requires `REVIEW_ELIGIBLE`, `buyerConfirmedAt` and `buyerCustomerId` equal to the session Customer. Every gate that is still undecided stays fail-closed: a guest enquiry reports "not found" (claim step not built), and the prepaid service completion record is not built, so prepaid services are not reviewable. Not done here: marking the enquiry `REVIEW_SUBMITTED` after a review (the seller plugin can subscribe to `ReviewSubmittedEvent`; the unique index already prevents a second review).

Prepaid service completion is decided (DEC-076: an attended live session, recorded from `ServiceSessionAttendedEvent`, implemented in `ReviewsPlugin`; the publisher is the future `BigBlueButtonPlugin`). The postpaid path: completion reported by the seller, buyer confirmation by single-use expiring token, dispute blocks eligibility, and the review submitted by the logged-in Customer equal to `buyerCustomerId`; postpaid label "Buyer-confirmed service completion — payment not verified by Saa9vi". **Start only when** token expiry, dispute procedure, guest-enquiry claim and prepaid completion record are decided in ADR-004.

### Task 13.5: Moderation, aggregates and Dashboard
> **Status (15 Dec 2026, DEC-072, DEC-074):** implemented. Admin API `productReviews`, `productReview`, `productReviewHistory`, `approveProductReview`, `rejectProductReview`, `setProductReviewReply`, all scoped to the active Channel; seller owner roles are granted `ReadProductReviews`, `ModerateProductReviews` and `ReplyToProductReviews` by name; React Dashboard page *Product Reviews* (`defineDashboardExtension`, no Angular). A seller cannot see or moderate another Channel's review (it reads as "not found"), and pending reviews never change the aggregate (checked against a booted server with two seller Channels, including cache invalidation inside the 60 second TTL). The review policy choices are DEC-074: items 1, 2 and 4 were accepted by the owner on 20 Dec 2026; the deletion and retention rule (item 3) is still with Legal and blocks only opening review submission to real customers (not the display of already-approved reviews, which ADR-004 governs). No storefront review UI is built yet, and a server-side gate (Task 13.6, DEC-095) keeps submission closed in production until Legal decides; eligibility is unchanged (prepaid services by attendance under DEC-076, digital downloads disabled until a completion-evidence rule exists, physical goods per ADR-011 and ADR-017 §5). Sellers provisioned after this change get the permissions automatically. **Existing seller Roles do not:** an operator must run the `reconcileSellerOwnerRoles` Admin mutation once after deploying (it is not scheduled).

Seller-scoped moderation and one public reply, buyer reports, cached aggregate rating invalidated on each moderation change, React Dashboard pages (`defineDashboardExtension`; no Angular), versioned `ReviewSubmitted` and `ReviewApproved` events. **Acceptance:** a seller cannot see or moderate another Channel's reviews; pending reviews never change the aggregate.

### Task 13.6: Review-submission feature gate *(built 21 Dec 2026, DEC-095)*
**Why.** DEC-074 item 3 (deletion and retention) is with Legal. Until it is decided, review submission must not be open to real customers. Before this task only a release gate said so: the Shop API mutations existed and no flag turned them off.

**Behaviour (as built; plan approved by the owner on 21 Dec 2026).**
- Plugin option `submissionOpen`: only the literal `true` opens it and the plugin default is closed. The host reads the environment variable `REVIEWS_SUBMISSION_OPEN` once, in `vendure-config.ts`: exactly `true` opens; unset or blank is **open in development and closed in production**; any other value (`false`, `yes`, a typo) is closed, even in development. A startup log line states the state, and opening it in production logs a warning that the retention rule (DEC-074 item 3) must be decided first. Opening it needs a server restart.
- While closed, `submitProductReview` and `updateProductReview` are refused with the stable code `REVIEW_SUBMISSION_CLOSED`, which appears as `extensions.code` in the GraphQL response (checked on a booted Vendure 3.9.0 server). The check is the first line of both service methods, before any read, validation or write, so a refused call stores nothing, writes no audit row, publishes no event and does not touch an existing review. `reviewEligibility` rewrites only targets that would have been `ELIGIBLE` to `eligible: false` with the new reason `SUBMISSION_CLOSED` (no evidence kind or verification label); `ALREADY_REVIEWED` and the other reasons, and `existingReviewId`, are unchanged. No separate submission-state query was added (owner decision, 21 Dec 2026); reconsider exposing it through the eligibility response when the storefront review UI is built.
- Not affected (confirmed by the owner, 20 Dec 2026): public reads of approved reviews and `Product.reviewSummary` (ADR-004), `myProductReviews`, `deleteProductReview`, `reportProductReview`, and all Admin API moderation and the Dashboard Product Reviews page.
  - `deleteProductReview` is a Customer voluntarily deleting their own review. It is separate from the unresolved DEC-074 policy for what happens when the Customer *account* is deleted. The existing ownership check stays (a review that is missing or not the Customer's removes nothing) and so does the existing `DELETED` audit event.
  - `reportProductReview` is a Customer reporting another review. It is a moderation and safety action and must remain available.
- Tests (explicit, with the gate closed; a test also loads the real `vendure-config` with a full production environment and the variable missing): closed gate refuses `submitProductReview` and `updateProductReview` and writes no row; `deleteProductReview` still removes the Customer's own review, writes one `DELETED` audit row, and does not remove another Customer's review; `reportProductReview` still records a report and still applies the hide threshold; public reads, `reviewSummary` and Admin moderation work while closed; open gate behaves as today; the default is closed in a non-dev environment.
- **Retention note (DEC-074 item 3).** The existing audit rows (`product_review_audit`) keep identifiers after a review is gone: the review id, the Channel id, the actor type and the Customer id as actor, and the review's state. This applies to a Customer deleting their own review (`DELETED`) and to account deletion (`ANONYMISED` or `DELETED`). No review text is kept in them. Whether those identifiers are kept, anonymised or purged is part of the eventual Legal retention decision, so the gate does not change them.
- Touches no payment, order or settlement behaviour.

## Phase 14 — BigBlueButton free room (ADR-005, ADR-006, PLUGIN-ROADMAP §3.4) — release 1.0 first

> Needs a BBB test server. Rules B1 to B12 are in PLUGIN-ROADMAP §3.4. The `saa9vi.com` BBB plugin is **study only** and far larger than release 1.0 needs: do not port organisations, billing, templates or the learning dashboard.

### Task 14.1: Entities, state machines and settings
`BbbServer` (encrypted secret), `BbbRoom`, `BbbMeeting` with guarded transitions and an optimistic `version`; cap settings through `settingsStoreFields` with seller Roles unable to write them (ADR-005). **Acceptance:** illegal transitions throw; a seller cannot write a cap; migrations produced with `npx vendure migrate`.

> **Status (16 Dec 2026, DEC-077):** built in `apps/server/src/plugins/bigbluebutton`. `BbbServer` (AES-256-GCM secret, write-only API, portal permissions `ReadBbbServers` and `ManageBbbServers`), `BbbRoom` and `BbbMeeting` with transition tables and an optimistic `version` updated in one statement by `BbbStateService`, partial unique indexes for one free room per Channel and one open meeting per room, migration `bbb-entities` made with the CLI. The cap settings already existed: `marketplaceQuotas.freeRoomDailyMinutes` and its neighbours belong to `SellerMarketplacePlugin` and only `ManageQuotaSettings` can write them, so this task adds none. Tasks 14.2 and 14.3 followed on 17 Dec (below). The portal Dashboard pages followed later on 17 Dec (DEC-079). Not built yet: join, the webhook and completion (Tasks 14.4 and 14.5), and the seller-facing "my room" page.

### Task 14.2: Free room at provisioning
Create the seller's single free room when `provisionFromApplication` commits, without breaking its transaction (the plugin listens for `SellerProvisionedEvent`, which Vendure publishes only after the transaction commits, and a scheduled task creates any room a missed event left out); BBB calls happen in a queue worker started after commit, idempotent and id-only (ADR-019). **Acceptance:** provisioning succeeds with BBB down and the room becomes usable later.

> **Status (17 Dec 2026, DEC-078):** built. `BbbFreeRoomService.ensureFreeRoom` inserts the room with `ON CONFLICT DO NOTHING` and re-reads it, so a repeat or a race gives the same row. A subscriber to `SellerProvisionedEvent` creates the room after the provisioning transaction commits (Vendure publishes events only then; this is the rule above, not "inside `provisionFromApplication`"), and the scheduled task `bbb-free-room-backfill` (every 10 minutes) creates a room for every `ACTIVE` seller Channel that has none. A reservation writes a `PENDING` meeting and publishes `BbbMeetingReservedEvent` after its own transaction; a subscriber then queues one id-only job on `bbb-meeting-provisioning`. The worker re-reads the meeting, skips it unless `PENDING`, calls `create` on the single enabled server and moves meeting and room to `ACTIVE`. If the answer to `create` is lost, the worker asks `getMeetingInfo` before it fails the meeting; a BBB refusal, or the last failed attempt, marks meeting and room `FAILED` and releases the reservation. The scheduled task `bbb-meeting-recovery` (every minute) requeues a `PENDING` meeting older than 30 seconds or a `PROVISIONING` one older than 120 seconds, and releases any `FAILED` meeting whose reservation is unsettled. The BBB client (`client/`) signs every call (SHA-256 by default, checksum proven against the vector in the BBB documentation), refuses redirects, limits time and answer size, and refuses XML that carries a DOCTYPE. **Not verified:** no real BBB server was available, so the client was run only against a fake server in `test/fake-bbb-server.ts` that checks the checksum; the `notFound` message key and the real XML shapes must be confirmed against the owner's server before launch.

### Task 14.3: Allowance, reservation and ledger
One writer for the daily allowance (45 minutes, `Asia/Kolkata` day, runtime values), short reservation transaction, append-only usage ledger unique on meeting and allowance record, `BbbUsageAdjustment` for corrections; `record=false` for the free room. **Acceptance:** exhausted allowance denies a new meeting; double reservation under concurrency yields one meeting.

> **Status (17 Dec 2026, DEC-078):** built, with one change from the wording above: the allowance has **no counter**. It is derived from three append-only tables (`bbb_allowance_grant`, `bbb_usage_ledger`, `bbb_usage_adjustment`, migration `bbb-free-room-allowance`). A grant is written at reservation with `reservedSeconds` and counts at that value until a ledger `MEETING_SECONDS` row exists, then at the ledger seconds, so a meeting that never reports its end keeps costing its reservation rather than becoming free. Reservation locks the room row (`pessimistic_write`), so there is one writer per Channel (B7). The day and month keys use the fixed +05:30 offset. The allowed length is the smaller of the daily and the monthly remainder; under 60 seconds raises `BbbAllowanceExhaustedError`, and no enabled server raises `BbbNoServerAvailableError`; neither creates anything. A second request while a meeting is open returns that meeting. `appendUsage` is idempotent on (meeting, grant, kind) and the first writer wins, so a release and a completion cannot both count. The caps come from the existing `marketplaceQuotas.*` settings: the seller Channel's own value, else the Default Channel's, else 45 minutes a day and 600 a month; `0` is a real value. The BBB `duration` sent is the allowed time plus `BBB_JOIN_GRACE_SECONDS` (300), `BBB_POLL_INTERVAL_SECONDS` (60) and `BBB_END_BUFFER_SECONDS` (120), in whole minutes; those three defaults are proposed and are open gates. The free room is always `maxParticipants=2` and `record=false`, set in one function (B11).

### Task 14.4: Access policy and join
*Built 19 Dec 2026 (DEC-084): `access/` folder of `BigBlueButtonPlugin`. The storefront join page for the invited person is not built; the Shop API is ready for it.*

One pure room-access policy used by both the status preview and the join action; authorization before provisioning; join URL derived per request and never stored; liveness through `getMeetingInfo`. **Suspended sellers (DEC-083):** the access policy and the meeting reservation also check that the Channel's seller can use BBB (`SellerReadinessPolicy.canUseBbb`: status `ACTIVE` and contact verified), read through a contract in `apps/server/src/contracts` so the BBB plugin does not import seller internals. This is a service-layer check, not a Role check, because learners join with a token and suspension only detaches administrator Roles. **Acceptance:** a denied user cannot create a meeting; preview denial equals join denial in a test table, and a suspended seller's room is denied for reserve, preview and join with no meeting row, allowance grant or BBB call created.

### Task 14.5: Webhook, completion and reconciliation
*Built 19 Dec 2026 (DEC-085): `callback/` and `completion/` folders of `BigBlueButtonPlugin`. BBB's end call has no signature, so each meeting's create call carries an HMAC token (keyed with the server secret) that the route checks before saving; the optional env var `BBB_CALLBACK_BASE_URL` turns the callback on, and the one-minute reconciliation job works with or without it. `ServiceSessionAttendedEvent` is not emitted in 1.0 (the free room has no buyer or order line); prepaid rooms in 1.1 publish it from the same completion function.*

Signed webhook with constant-time check and `401` on bad signature, persist-before-process inbox, a single idempotent completion function under a pessimistic lock, reconciliation that acts only on a confirmed remote end, with a grace period and a maximum-duration ceiling. **Acceptance:** running completion twice, a BBB outage, and a bad checksum each leave usage unchanged or correct.

### Task 14.6: Real-server evidence for completion *(plan approved 21 Dec 2026, DEC-096)*
*Step 1, built in PR #66:* two info lines, one when an end callback verifies (internal meeting id only) and one per completion with its source, **end-time basis** (`CALLBACK_RECEIVED_AT`, `BBB_END_TIME`, `SCHEDULED_END` or `RECONCILIATION_TIME`), start, end, reserved and billed seconds; no token, secret or BBB meeting id. Billing is unchanged.

*Step 2, the owner's three runs* on the real BBB server with `BBB_CALLBACK_BASE_URL` set to the API's public https origin: **A** a normal end by the teacher; **B** a meeting that runs out its duration; **C** callbacks off, so reconciliation closes it. For each run record the sanitized log lines, the Dashboard meeting row (state, billed seconds) and, for an ended meeting, BBB's raw `getMeetingInfo` answer with the checksum and secret removed. The evidence must establish: whether BBB calls `meetingEndedURL` and with which query keys (the endpoint expects `meetingID` and `token`); the exact `notFound` answer; what `endTime` and `startTime` mean; and **how each meeting was closed and how its billed duration was derived**. A `notFound` answer alone proves BBB closed the meeting, not how long it ran or that the billed time is right.

*Step 3:* a docs-only PR updates DEC-085 (verified or corrected) and ticks the RUNBOOK gate; if BBB's real answers differ from the assumptions, a separate fix PR follows. No billing-rule change without the owner.

## Reviewing AI output (checklist for you, per task)

- [ ] Did it read `AGENTS.md` and the cited ADR before writing code?
- [ ] Env vars read in `vendure-config.ts` only, passed via plugin `.init()`?
- [ ] `RequestContext` passed to all service/TransactionalConnection calls?
- [ ] Job data uses `ctx.serialize()` or plain fields, not raw ctx, and carries ids rather than addresses, phones or coordinates (ADR-019)?
- [ ] No secret values pasted into the conversation or committed?
- [ ] `npm run build` green; targeted tests pass?
- [ ] GraphQL additions covered by tests (happy path + failure)?
- [ ] Permission checks on resolvers, not just dashboard UI?
- [ ] Docs updated (runbook/routes/ADR status) when the task says so?
- [ ] Schema changes produced by `npx vendure migrate -g <name>`; no hand-written migrations or manual DB edits?
- [ ] Claims about Vendure behaviour backed by the source in `packages/core/src` or `https://docs.vendure.io/llms.txt`, not memory?

## Task → doc traceability

| Task | Governing doc |
|---|---|
| 1.1–1.3 | ADR-008 (context), RUNBOOK |
| 2.1–2.2 | ADR-008 §1–2, flow doc |
| 2.3 | ADR-008 §2, email handler patterns |
| 2.4 | ADR-008 §5, multi-vendor doc |
| 2.5 | ROUTES.md, flow doc |
| 2.6 | ADR-009 |
| 2.7 | ADR-008 §4, ADR-001 (isolation) |
| 2.8 | ADR-008 (cleanup), Scheduler docs |
| 2.9 | ADR-010, Vendure Auth core concept |
| 3.3 | ADR-008 §3 (edge layer), DEC-028 |
| 3.x | RUNBOOK pre-launch checklist |
| 4.1–4.5 | ADR-012, ADR-008 §5, flow doc (category assignment), RUNBOOK |
| 5.1–5.5 | ADR-011, ADR-003, ADR-004, ARCHITECTURE §5 |
| 6.1–6.6 | ADR-013, ARCHITECTURE §5 (Storefront topology), ROUTES, RUNBOOK |
| 7.1–7.6 | ADR-014 (7.6 with ADR-015 §3) |
| 8.1–8.5 | ADR-015, ADR-011 §5, §6, §9, ADR-012 |
| 8.6–8.7 | PLUGIN-ROADMAP §3.8 (E1–E5, M1–M5), ADR-007, ADR-009, ADR-013 §8, ADR-015 §4 |
| 9.1–9.3 | ADR-016, ADR-011 §4, ADR-015 §4 |
| 11.1–11.4 | ADR-019, ARCHITECTURE §13 (11.3 also DEC-096) |
| 11.5 | ADR-019 §4, PLUGIN-ROADMAP §3.8 (L1–L7) |
| 10.1–10.3 | ADR-017 (Accepted direction; §8 for the pilot), ADR-020, ADR-011 §4, §5, §7, ADR-013 §5 |
| 12.1–12.6 | ADR-013 §2, §3, §8, ADR-003, ADR-002, ADR-019 §1, PLUGIN-ROADMAP §3.2 (P1–P8), Vendure Payment core concept |
| 13.1–13.5 | ADR-004 (amended 11 Dec 2026), ADR-017 §5, ADR-013 §8, PLUGIN-ROADMAP §3.3 (R1–R8) |
| 14.1–14.6 | ADR-005, ADR-006, ADR-008 §5, ADR-019, PLUGIN-ROADMAP §3.4 (B1–B12), DEC-085, DEC-096 |
