# Operations Runbook

## Access points

### Production (`*.saa9vi.com`)

| Surface | URL | Backend |
|---|---|---|
| Storefront | `https://storefront.saa9vi.com` | Next.js |
| *(Proposed, ADR-013)* Marketplace storefront | marketplace host(s) | Next.js, `STOREFRONT_MODE=marketplace`, Default Channel |
| *(Proposed, ADR-013)* Shared seller storefront | seller platform hosts + approved custom domains | One Next.js deployment, `STOREFRONT_MODE=seller`, host → Channel allow-list |
| Vendure server + dashboard | `https://core.saa9vi.com` | Vendure |
| Dashboard (tunnel dev override) | `https://core.saa9vi.com/dashboard` | Proxied to Vite :5173 in local tunnel dev |

### Local combined development (`npm run dev` from repo root)

| Surface | URL | Notes |
|---|---|---|
| Storefront + single-origin proxy | `http://localhost:3000` | Next.js `rewrites()` forward `/shop-api`, `/admin-api`, `/dashboard`, `/assets`, `/mailbox`, `/graphiql`, `/health` to Vendure on `:3002` |
| Vendure server (direct internal) | `http://127.0.0.1:3002` | Configured via `VENDURE_SERVER_PORT=3002` in root `package.json`; Vite dashboard built into `apps/server/dist/dashboard` |

## Dashboard proxy (Cloudflare tunnel)

**Context:** When using standalone `vendure dev dashboard`, `DashboardPlugin` proxies `/dashboard` to the Vite dev server (:5173) with a 1-second health check. Under heavy load, routing `/dashboard` directly to Vite (`core.saa9vi.com/^/dashboard -> http://localhost:5173`) avoids Vite proxy flapping. In production (and under root `npm run dev` serving built dashboard assets from `dist/dashboard`), no Vite dev proxy is needed.

## Health checks

```bash
# Local combined dev (via Next.js rewrite on :3000 or direct :3002):
curl -sf http://127.0.0.1:3000/health
curl -sf http://127.0.0.1:3002/health

# Shop API + default channel token (use your own database's token, shown on the Dashboard Channels page):
curl -s -H "vendure-token: <default-channel-token>" \
  -H 'Content-Type: application/json' \
  -d '{"query":"{ activeChannel { id code token } }"}' \
  http://127.0.0.1:3000/shop-api
```

## Database modes

- **PostgreSQL only (local, staging, production):** set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_SCHEMA` (optional), `DB_USERNAME`, `DB_PASSWORD`. There is no SQLite mode.
- Schema changes go through migrations only (`synchronize: false`): run `npx vendure migrate -r` from `apps/server` after every pull. Never set `synchronize: true`.

### Setting up a fresh database (checked 1 Jan 2027 on an empty local PostgreSQL)

1. Create an empty PostgreSQL database and a role that owns it. Use a separate local development database, never one that holds real data.
2. Set the `DB_*` variables and the other required variables in `apps/server/.env` (see the table below).
3. From the repository root run `npm install`, then from `apps/server` run `npx vendure migrate -r`. On an empty database all 17 migrations apply, in order, and create the whole schema. Running it again reports "No pending migrations found".
4. **Expected warning, not an error:** after the run Vendure prints "Your database schema does not match your current configuration" and lists `CREATE TABLE "razorpay_*"` statements (fee ledger, merchant account, payment record, refund record and route transfer tables). The Razorpay entities have no migration yet. It is being held back on purpose with the gated Razorpay work (DEC-099, DEC-100: payment implementation is not authorised). Until that migration exists those tables are absent, so the Razorpay features cannot run on a fresh database. Do not "fix" the warning by setting `synchronize: true`, by writing SQL by hand, or by committing a generated migration inside an unrelated PR.
5. Never point `migrate -g` at a shared database. To generate a migration, use a fresh scratch database and write the file to a scratch folder first (`npx vendure migrate -g <name> -o <scratch dir>`), then copy it in unedited.

## Environment variables

**Rules:**
- Platform secrets are resolved from server `process.env` only (`vendure-config.ts` / `email.config.ts`) — never persisted in DB handler args or exposed to browser code.
- In production (`APP_ENV` !== `'dev'`), `assertProdEnv()` (`apps/server/src/infrastructure/production-env.ts`) fails fast at startup and names **every** missing or invalid variable in one error (names only, never values): the secrets, the five `DB_*` connection variables (`DB_PORT` must be a whole number from 1 to 65535), `DASHBOARD_URL`, `STOREFRONT_URL` and `ASSET_URL_PREFIX` (each must be an http or https URL, and the asset prefix must not use `my-shop.com`), `EMAIL_FROM_ADDRESS`, `SELLER_NOTIFICATION_RECIPIENTS` (at least one email address), `OTP_HMAC_SECRET` (must differ from `COOKIE_SECRET`) and the Redis variables. `createEmailPluginConfig()` separately requires `EMAIL_TRANSPORT=smtp` or `ses` (never silently falling back to `/mailbox` file transport).

### Server (`apps/server/.env`)

| Variable | Purpose | Status |
|---|---|---|
| `APP_ENV` | Set `dev` for local dev; any non-`dev` value enables strict production validation, `HardenPlugin` prod mode, `csrfPrevention`, `secure` cookies, and disables `GraphiqlPlugin` & `dummyPaymentHandler` | required |
| `VENDURE_SERVER_PORT` / `PORT` | Vendure HTTP port. The server default is `3000`, but the storefront rewrites to `VENDURE_INTERNAL_PORT` (default `3002`); the two defaults match only in the root `npm run dev` script. **In production set both explicitly to the same port** | set explicitly in prod |
| `TRUST_PROXY_HOPS` | Express `trust proxy` hop count, so per-client limits see the real client IP. Unset **or blank** means `1`; `0` means no proxy; anything but a whole number from 0 to 10 stops startup. Count every proxy between the browser and Vendure (for example Cloudflare, then Next.js rewrites, may be `2`) and check it once against a logged client IP | optional (default `1`) |
| `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_SCHEMA` / `DB_USERNAME` / `DB_PASSWORD` | PostgreSQL connection. Only PostgreSQL is supported; there is no SQLite mode and no `DB_TYPE`. `DB_SCHEMA` is optional (PostgreSQL's default schema when blank) | `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USERNAME`, `DB_PASSWORD` required in prod |
| `COOKIE_SECRET` | Session cookie signing key & HMAC fallback | required in prod |
| `OTP_HMAC_SECRET` | Dedicated HMAC-SHA256 secret for OTP & `publicToken` hashing. Required in production and must differ from `COOKIE_SECRET` (the fallback to `COOKIE_SECRET` exists for development only, so rotating the cookie secret never invalidates OTP hashes) | required in prod |
| `EMAIL_TOKEN_ENCRYPTION_KEY` | 64-hex AES-256-GCM key for encrypting tokens & OTPs in queued email job payloads | required in prod |
| `SUPERADMIN_USERNAME` / `SUPERADMIN_PASSWORD` | Break-glass superadmin credentials (never keep `superadmin` in prod) | required in prod |
| `CORS_ORIGINS` | Comma-separated list of full origins, each exactly as a browser sends it: scheme and host (and port), with no path and no trailing slash, for example `https://core.saa9vi.com,https://storefront.saa9vi.com`. Ignored in `APP_ENV=dev`, enforced in prod; a bare hostname never matches and stops startup | required in prod |
| `ASSET_URL_PREFIX` | Public prefix of uploaded files; the file path is appended directly, so it **must end with `/`**, for example `https://core.saa9vi.com/assets/` (it must not contain `my-shop.com`) | required in prod |
| `SESSION_DURATION` | Vendure session lifetime | optional (default `7d`) |
| `DASHBOARD_PUBLIC_HOST` / `DASHBOARD_URL` | Public dashboard host & link base URL. `DASHBOARD_URL` is required in production because its default is `localhost`, which would put broken links in seller emails | required in prod |
| `STOREFRONT_URL` | Base storefront URL used in emails & redirects | required |
| `RECAPTCHA_SECRET_KEY` | Google reCAPTCHA v3 secret for server-side `siteverify` (skipped only when `APP_ENV=dev` and unset) | required in prod |
| `RECAPTCHA_MIN_SCORE` | Minimum reCAPTCHA v3 score threshold (`0.5` default) | optional |
| `RECAPTCHA_ALLOWED_HOSTNAMES` | Comma-separated **bare hostnames** that Google reports for a verified token, such as `storefront.saa9vi.com` (no `https://`, path or port). A URL here never matches and would reject every seller application, so startup refuses it | optional |
| `EMAIL_TRANSPORT` | `file` (dev only), `smtp` (`SMTP_HOST/PORT/SECURE/USER/PASS`), or `ses` (`AWS_ACCESS_KEY_ID/SECRET/REGION/SES_SENDING_RATE`). SMTP certificate checks are switched off only when `APP_ENV=dev` and `SMTP_HOST` is a loopback address (`localhost`, `127.x.x.x`, `::1`); any other host always verifies the certificate | required in prod (`smtp` or `ses`) |
| `EMAIL_FROM_ADDRESS` | Sender address for outbound emails, for example `"Saa9vi" <noreply@saa9vi.com>`. Required in production so a default is never sent by accident | required in prod |
| `SELLER_NOTIFICATION_RECIPIENTS` | Comma-separated ops email addresses for `SellerProvisionedEvent` notifications (ADR-009). Seller applications are always on, so at least one address is required; without it the notice is skipped with only a log warning | required in prod |
| `REVIEWS_REPORT_HIDE_THRESHOLD` | Number of distinct buyer reports that hides an approved review until a moderator decides (default `1`; ADR-004, DEC-074) | optional |
| `REVIEWS_CUSTOMER_DELETION_POLICY` | `ANONYMISE` (default: keep text and rating, drop name and link) or `DELETE` when a Customer is deleted; retention is a Legal decision (DEC-074) | optional |
| `REVIEWS_SUBMISSION_OPEN` | Review submission gate (DEC-095, DEC-074 item 3). Exactly `true` opens `submitProductReview` and `updateProductReview`. **Unset or blank: open in development, closed in production.** Any other value (`false`, `yes`, a typo) is closed, even in development. While closed those two mutations fail with `extensions.code = REVIEW_SUBMISSION_CLOSED`; delete, report, public reads and moderation keep working. Opening it needs a server restart and logs a warning in production. Do not set it to `true` before Legal decides review retention | optional (closed in prod when missing) |
| `REVIEWS_FULFILLMENT_BACKED_CLASSIFICATIONS` | Comma list of Product classifications reviewable after delivery (default `PHYSICAL_GOODS`; `DIGITAL_DOWNLOAD` stays off until its completion rule is decided, see ADR-004). Prepaid services are attendance-based and not listed here | optional |
| `REVIEWS_MIN_ATTENDED_SECONDS` | Seconds of live-session attendance a buyer needs before reviewing a prepaid service, summed over the order line's sessions (default `600`; DEC-076) | optional |
| `BBB_SERVER_SECRET_ENCRYPTION_KEY` | AES-256-GCM master key (32 or more random characters) for stored BigBlueButton server secrets (DEC-077). Without it no server secret can be saved; the server will not start in production | required in prod |
| `BBB_SERVER_SECRET_ENCRYPTION_KEY_PREVIOUS` | The old master key while server secrets are re-saved after a rotation | optional |
| `BBB_JOIN_GRACE_SECONDS` | Seconds added to the BBB meeting length so a person can join after the meeting is created (default `300`; DEC-078, proposed value) | optional |
| `BBB_POLL_INTERVAL_SECONDS` | Seconds added for the gap between completion checks (default `60`; DEC-078, proposed value) | optional |
| `BBB_CALLBACK_BASE_URL` | Public origin of this API server, such as `https://api.saa9vi.com`, where BigBlueButton can send its end-of-meeting call (`GET /webhooks/bbb/meeting-ended`, Task 14.5, DEC-085). Optional: without it no callback is requested and the one-minute reconciliation job closes finished meetings instead | optional |
| `BBB_END_BUFFER_SECONDS` | Seconds added so BBB's own timer never ends a meeting before ours (default `120`; DEC-078, proposed value) | optional |
| `SELLER_REVIEW_RECIPIENTS` | Removed with `SellerReviewRequiredHandler` (ADR-009); the server no longer reads it, so it can be deleted from deployments. Use `SELLER_NOTIFICATION_RECIPIENTS` | removed |
| `MCP_TOKEN_SECRET` / `MCP_ISSUER` / `ENABLE_MCP_IN_PROD` | MCP plugin OAuth secret/issuer (`McpPlugin` disabled in prod unless `ENABLE_MCP_IN_PROD=true`). `MCP_TOKEN_SECRET` is **always required** (the server refuses to start without it, even when MCP is off); `MCP_ISSUER` defaults to `localhost`; with `ENABLE_MCP_IN_PROD=true` it is required and must be a public https URL (not localhost), or startup stops | `MCP_TOKEN_SECRET` required in prod |
| `SMS_PROVIDER` / `TWILIO_*` | Phone OTP SMS transport | deferred (ADR-008) |
| `GOOGLE_OAUTH_CLIENT_ID` | Google Identity Services client ID for Admin social login (ADR-010) | planned (after Phase 2) |
| `RAZORPAY_*` | Platform Razorpay keys & webhook secrets | planned (1.1) |
| `RAZORPAY_PER_ORDER_FEE_MODE` / `RAZORPAY_PER_ORDER_FEE_PAISE` | ADR-014 per-order platform fee. Mode is `SHADOW` (default; recorded, never charged) or `NETTED` (deducted from seller settlements; needs the Finance/Legal approval in ADR-014). The amount is a whole number of paise, zero or more; unset uses the 500-paise default and logs a warning outside dev. A value that is set but invalid (blank spaces, decimal, negative, text) stops the server at startup, and `NETTED` without an explicit amount stops it too. An unrecognised mode logs a warning and runs as `SHADOW`. See `infrastructure/razorpay-fee-config.ts` | optional (set the amount explicitly before any `NETTED` use) |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` / `REDIS_DB` / `REDIS_TLS` / `REDIS_QUEUE_PREFIX` / `REDIS_ALLOW_NO_PASSWORD` | BullMQ job queue connection (ADR-019, DEC-068). Production requires `REDIS_HOST`, `REDIS_QUEUE_PREFIX` (2 to 63 characters, never `bull`) and `REDIS_PASSWORD` unless `REDIS_ALLOW_NO_PASSWORD=true` for a private network. Redis must use `maxmemory-policy noeviction` and AOF | required in prod (enforced at startup) |
| `S3_BUCKET` / `S3_REGION` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (required outside dev) and `S3_ENDPOINT` / `S3_FORCE_PATH_STYLE` (optional) | S3-compatible asset storage (ADR-019 §2, DEC-096). Outside dev the server uses Vendure's S3 strategy and refuses to start when a required variable is missing, the bucket name contains a space or `/`, `S3_ENDPOINT` is not an https origin without a path, or `S3_FORCE_PATH_STYLE` is not `true` or `false`; it never falls back to local disk. In dev (`APP_ENV=dev`) these are ignored and files stay in `apps/server/static/assets`. Production target: OCI Object Storage, Mumbai (`ap-mumbai-1`), through its S3 compatibility API: set `S3_ENDPOINT` to the bucket's compatibility endpoint and the credential to a Customer Secret Key (the exact endpoint, region and path-style values are confirmed by the live compatibility check in [ASSET-STORAGE](ASSET-STORAGE.md); do not guess them). **The bucket is private and is created separately; give the credential no bucket-creation or policy rights.** Assets are still delivered by Vendure's `/assets` route, so `ASSET_URL_PREFIX` stays `https://core.saa9vi.com/assets/`. Secrets go only in the server `.env` | **required outside dev** (live verification and the copy of existing assets are still a mandatory launch gate) |

### Storefront (`apps/storefront/.env.local`)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SITE_NAME` / `NEXT_PUBLIC_SITE_URL` | Public storefront brand name and URL |
| `NEXT_PUBLIC_VENDURE_SHOP_API_URL` / `VENDURE_SHOP_API_URL` | Shop API URL (e.g. `http://localhost:3000/shop-api` via rewrite, or `https://core.saa9vi.com/shop-api`) |
| `VENDURE_INTERNAL_PORT` | Internal Vendure port used by Next.js `rewrites()` (default `3002`) |
| `VENDURE_CHANNEL_TOKEN` | Default marketplace channel token (read it from your own database's Channels page; it differs per database). *(Proposed, ADR-013)* honoured only when `STOREFRONT_MODE=marketplace`; **must not be set** on the seller deployment |
| `STOREFRONT_MODE` *(Proposed, ADR-013)* | `marketplace` or `seller` |
| `SELLER_HOST_MAP_FILE` *(Proposed, ADR-013)* | Path to the server-side host → Channel allow-list (JSON: `host`, `channelCode`, `channelToken`, `sellerCode`, `enabled`). Deployment config; never committed with real tokens, never exposed to the browser |
| `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` | Google reCAPTCHA v3 public site key |
| `NEXT_PUBLIC_SELLER_DASHBOARD_URL` | Target URL for seller dashboard CTA buttons (defaults to `/dashboard`) |
| `NEXT_PUBLIC_ASSET_HOST` | Optional production asset hostname added to Next.js `images.remotePatterns` |
| `REVALIDATION_SECRET` | Secret authenticating Next.js cache revalidation requests |

### Starting the storefront

The storefront runs as a normal Next.js Node server, not a standalone build (`next.config.ts` has no `output: 'standalone'`). On the host:

```
git pull && npm install
npm run build:server
npm start            # root script: server, worker and the storefront from its previous build
# in a second terminal, while the server answers on its port:
npm run build:storefront
# then stop `npm start` (Ctrl+C) and run it again
```

**Vendure must be running and reachable while the storefront is built.** `next build` fetches the active Channel (its default currency and languages) and prerenders pages with it. The storefront never guesses a currency: if Vendure is unreachable or `VENDURE_CHANNEL_TOKEN` matches no Channel, `next build` **stops** with "The storefront cannot load its Channel from Vendure. Check that Vendure is running and that VENDURE_SHOP_API_URL and VENDURE_CHANNEL_TOKEN are correct", and a failed lookup is never cached. (Before this check existed, a build made with the server down cached a `USD` fallback for up to an hour, which fails on an INR marketplace with `The currency "USD" is not available in the current Channel`.) The currency for a request is the `vendure-currency` cookie only when the Channel offers that currency, otherwise the Channel's default currency, so an old cookie is ignored instead of breaking pages. Before building, check the Channel the storefront will see:

```
curl -s http://127.0.0.1:3002/shop-api -H 'content-type: application/json' -H "vendure-token: $VENDURE_CHANNEL_TOKEN" \
  -d '{"query":"{activeChannel{code defaultCurrencyCode availableCurrencyCodes}}"}'
```

It should show `INR` for the default Channel.

`next start` reads `apps/storefront/.env.production.local`, `.env.local`, `.env.production` and `.env` at start. `NEXT_PUBLIC_*` values and the Vendure rewrites (`VENDURE_INTERNAL_PORT`) are fixed when the storefront is **built**, so after changing them run `npm run build:storefront` and restart. Secrets such as `REVALIDATION_SECRET` are read at start. Keep the reverse proxy (Cloudflare tunnel) in front of port 3000. If the storefront is later packaged in a container, `output: 'standalone'` can be added back then, together with a step that copies `public/` and `.next/static` next to the generated server.

### Per-seller channel tokens

Each provisioned seller Channel receives a unique generated token at provisioning time. Never hardcode channel tokens in source files. A Channel token is a **selector, not a secret or credential** (ADR-001): treat it as non-secret identification, never as proof of access.

### Seller storefront hosts *(Proposed — ADR-013)*

- Nginx routes marketplace hosts to the marketplace deployment and **all** seller hosts to the single shared seller deployment. Nginx sets `Host` and `X-Forwarded-Host`, **overwrites** any client-sent `X-Forwarded-Host`, and returns 404 for `/shop-api`, `/admin-api`, `/dashboard`, `/mailbox` and `/graphiql` on seller hosts. Next.js listens only to Nginx / the Cloudflare tunnel.
- Adding a seller host (Stage 0): after the seller is `PROVISIONED`, add an entry to `SELLER_HOST_MAP_FILE` (exact host, `channelCode`, token, `enabled: true`), reload the seller deployment, wait at least `channelCacheTtl` (default 30 s) for other Vendure instances, then smoke-test the host. Custom domains additionally need DNS ownership verification and a TLS certificate before the entry is enabled.
- Suspending, rejecting or deleting a seller: set the entry to `enabled: false` (the host then fails closed) in the same change window.
- An unknown host returning 404 is the **expected** behaviour, not an incident.

### Operator rules for seller Channels

- Do **not** create or duplicate seller Channels in the stock Vendure Dashboard. One primary Channel per Seller (DEC-029); only the provisioning service creates seller Channels.
- Do **not** manually edit the database. Schema changes go through `npx vendure migrate`; data corrections go through a reviewed admin mutation or script.
- Seller-owner Roles are managed by the provisioning/reconcile code. Do not hand-edit them in the Dashboard.
- *(Proposed, ADR-012)* Platform Facets/Collections are edited only by superadmin; after adding a FacetValue or Collection to a category, run the category propagation (or wait for the nightly reconcile) and confirm drift is zero.

### Dispatch zones and pilot sellers (Admin API; production effect only once switched on)

Dispatch stays inert until **all** of these hold: the plugin switch is on, a zone is enabled for the seller's Channel, the seller has opted in and an operator has approved it (ADR-017 section 8). The operations are in the Admin API (Dashboard pages come later, PR E): `saveDispatchZone`, `setDispatchZoneEnabled`, `approveDispatchSeller`, `suspendDispatchSeller`, `reinstateDispatchSeller`, and the seller's `optInToDispatch` and `myDispatchStatus`. Every change needs a reason and writes one audit row; repeating a change already in force does nothing.

- Permissions: `ManageDispatchPlatform` (Super Admin and platform operators) and `ManageSellerDispatch` (a seller administrator). The seller permission is **not** on the default seller-owner Role. **Caution:** `reconcileSellerOwnerRoles` resets every `seller-owner-*` Role to exactly `SELLER_OWNER_BASE_PERMISSIONS`, so a permission added to a Role by hand is removed the next time it runs, and hand-editing those Roles is against the rule above. For the pilot the permission has to be added to the base template in code (an owner-approved, reviewed change); until then an operator who opts a seller in on its written request would have to do it outside this API, which is not supported.
- New zones are created **switched off**. Enable them in a second step with a reason. Disabling is the kill switch: it stops new dispatches in that zone at once and leaves Fulfillments already sent alone.
- A zone change and the Driver Platform zone must agree (DEC-112; Saa9vi's zone is authoritative, there is no live sync). Order of work: **narrowing** the allowlist: change Saa9vi first, then the Driver Platform zone whose `saa9viDispatchZoneRef` equals the Saa9vi `zoneCode`; **widening**: the Driver Platform zone first, then Saa9vi. Record both changes in one ticket. The audit row holds a short hash of the sorted pincode list, so the two sides can be compared without copying the list.
- Limits the API enforces: zone code 3 to 64 lowercase letters, digits and hyphens; 1 to 200 distinct six-digit pincodes; distance 1 to 7 km; delivery attempts 1 to 3; acceptance window 1 to 30 minutes (the Driver Platform uses a fixed 10 minutes today); pin accuracy empty or 10 to 1000 m.

## Vendure upgrades

Current version: **3.9.0** (upgraded 19 December 2026 from 3.8.3; 3.8.3 came on 15 December 2026 from 3.8.2). **3.9.0 changes the database schema: after `git pull` run `npm install` at the root, then `npx vendure migrate -r` in `apps/server` before starting the server.** All nine `@vendure/*` packages in `apps/server/package.json` move together; the lockfile must resolve a single `@vendure/core`.

Upgrade steps: bump the packages, `npm install`, then `npx tsc -p apps/server/tsconfig.json`, the vitest suite, and `npx vendure migrate -g <name> -o <scratch dir>` against a PostgreSQL database built from the repo migrations. An empty `up()` means the upgrade changes no schema. Update the current-version statements (`README.md`, `apps/server/README.md`, and in `AGENTS.md` the opening line, the runtime-versions line and the Vendure source tag link); leave dated "checked on 3.8.x" notes as they are. Re-run the ADR-022 gate (compare `order-splitter`, seller and stock strategies, state machine, calculator against the previous version) and note the date in VENDURE-ALIGNMENT.

**3.9.0 (19 December 2026)**

- Migration `1797674207084-vendure-3-9-0.ts`, generated with `npx vendure migrate -g vendure-3-9-0` and not edited. It adds nullable columns to `administrator` (`invitedAt`, `invitedById` with a foreign key), `order_line` (`quotedQuantity`, `quotedLinePrice`) and `order_line_reference` (`pricedExactly`, `price`, `priceWithTax`); creates an index on `job_record (queueName, state, createdAt)`; drops the `job_record.createdAt` index and the `stock_level.productVariantId` index. It matches the Vendure changelog and nothing else. A second `migrate -g` against the migrated database found no further changes. `down()` was run by the migration rollback test.
- Job queue: production uses BullMQ (Redis), so the `job_record` index change only touches a table that exists and stays unused there.
- `createAdministrator` without a password now sends an invitation and fails if no authentication strategy can invite. Seller provisioning always passes a password (checked before it calls Vendure), so it is not affected. We have not turned on admin invites for any flow.
- MCP plugin: tool outputs for Product, ProductVariant, Customer, Order, OrderLine, ShippingMethod and PaymentMethod now include readable custom fields. Fields marked `internal` and fields whose `requiresPermission` the caller lacks are left out. Our Order `paymentPurpose` and `razorpaySettlementStatus` are `internal`; ProductVariant `digitalAssetReference` needs `manageSellerDigitalDownloads`. MCP stays off in production unless `ENABLE_MCP_IN_PROD=true`. Product `ownerChannelId` is hidden from the Shop API (`public: false`) but has no permission requirement, so MCP callers who can read products will now see it (it is a channel id, not a secret).
- Refunds: no deprecations in the release; `PaymentMethodHandler` signatures are unchanged; the new refund helpers (`getRefundLineTotal`, `previewRefundLineTotal`) are `@internal`. The fix for refunding exactly priced lines does not apply, because we set no exact line prices. Our Razorpay refund code was not changed.
- The release was about one day old when we upgraded (3.8.3 was 11 December). All nine packages had npm `latest` = 3.9.0 on 19 December.
- Verified: type checks, 482 tests, lint, Dashboard build, and a booted server answering the Admin and Shop APIs. Not exercised: the new admin invite flow, exact-price orders, the LISTEN/NOTIFY job wake-up (not used with BullMQ).

**3.8.3 security fixes**

- GHSA-6x5r-w856-h7x7 (3.8.0 to 3.8.2): `customFields` exposed an `__entity__` field. Fixed.
- GHSA-9f44-m8g8-4jf9: password change and reset did not end existing sessions. Fixed.

**Session behaviour since 3.8.3** (operators should expect this)

- `updatePassword` (Shop and Admin API) and `updateAdministrator` with a new password end the user's *other* login sessions; the session making the request stays signed in.
- `resetPasswordByToken` ends all of the user's login sessions, including the current one.
- Verified on a booted 3.8.3 server for `updateCustomerPassword`; password reset by token and `updateAdministrator` were not exercised.
- `SessionService.deleteSessionsByUser` (used by seller verification) is unchanged and still compiles.

Other 3.8.3 notes: `formatMoney` in `order-confirmation/body.hbs` is unaffected while money precision stays at the default 2 (we set no custom `moneyStrategy`); `cancelOrder` is now a no-op if an OrderProcess refuses the `Cancelled` transition; `setShippingMethods` no longer removes one ShippingLine too many when the method count drops (relevant to `SellerShippingLineAssignmentStrategy`; the single-seller cart rule keeps this rare).

## Pre-launch checklist

- [x] **Fail-fast production env guard**: `assertProdEnv()` enforces the secrets, all five `DB_*` variables, `DASHBOARD_URL`, `EMAIL_FROM_ADDRESS`, `SELLER_NOTIFICATION_RECIPIENTS`, `OTP_HMAC_SECRET`, `CORS_ORIGINS`, `ASSET_URL_PREFIX` and the Redis variables when `APP_ENV !== 'dev'` (DEC-093)
- [x] **GraphQL & auth hardening**: `HardenPlugin` (`maxQueryComplexity: 5000`, `hideFieldSuggestions: !IS_DEV`), `csrfPrevention: !IS_DEV`, strict `CORS_ORIGINS`, `httpOnly`/`SameSite=Lax`/`secure` cookies, `IS_DEV`-gated `GraphiqlPlugin` and `dummyPaymentHandler`, and server-side password complexity policy
- [x] **Block `/mailbox` in production**: `createEmailPluginConfig()` throws on startup if `EMAIL_TRANSPORT` is not `smtp` or `ses` when `APP_ENV !== 'dev'`
- [ ] **Single-channel invariant alert** (ADR-001 §1): a nightly scheduled task (`seller-marketplace-check-single-channel-invariant`, 03:15) writes one `error` log line from context `SingleChannelInvariantTask` for each Seller that owns more than one Channel. It only reads and logs; `singleChannelOwnershipViolations` shows the same list on demand. **Status:** code safeguard implemented; **alert routing is an outstanding Operations task** (route the `SingleChannelInvariantTask` context at `error` level to the production monitoring system, then tick it here); data-level enforcement is not implemented (the rule is protected by controlled provisioning, and this task only reports a breach).
- [x] **Seller onboarding hardening**: No step-1 password capture, `publicToken` + `httpOnly` cookie session, persisted OTP attempt lockout (`rawConnection.transaction`), AES-256-GCM OTP encryption, atomic single-transaction provisioning, legacy registration disabled (`enableLegacySellerRegistration: false`), and hourly expiry/purge cron (`applicationExpiryScheduledTask`)
- [x] **Storefront hardening**: Security response headers, `dangerouslyAllowLocalIP` restricted to non-production, client IP forwarding on mutations
- [ ] **Checkout policy (ADR-021 Amendment 1, DEC-103, both Proposed until verified):** guest checkout is off and anonymous order-by-code access is off, set in `src/infrastructure/checkout-policy.config.ts` (no environment variable). A buyer must log in before entering checkout, paying or reading an order; guest browsing and carts still work. Release the server and storefront changes together: with only the server change a guest sees a contact form that fails; verify guest cart through login and registration on the marketplace and a branded seller storefront before go-live.
- [ ] Configure Cloudflare WAF (OWASP managed ruleset) on `core.saa9vi.com`, with per-route rate limits (onboarding mutations tightest, then auth, then Shop API reads)
- [ ] Rotate `SUPERADMIN_PASSWORD`, `COOKIE_SECRET`, `OTP_HMAC_SECRET`, `EMAIL_TOKEN_ENCRYPTION_KEY`, and `RECAPTCHA_SECRET_KEY` to fresh production secrets before go-live
- [ ] Set `ENABLE_MCP_IN_PROD` omitted/`false` unless remote MCP is explicitly required
- [ ] **BigBlueButton (DEC-077):** set `BBB_SERVER_SECRET_ENCRYPTION_KEY` from the secret manager, run the `bbb-entities` and `bbb-free-room-allowance` migrations, then add the BBB server in the Dashboard API (`createBbbServer`); do not paste the BBB shared secret into tickets or chat Until a real BBB server has answered one `create` and one `getMeetingInfo` from this code, treat the BBB client as unverified (DEC-078); the free room needs one enabled server or every reservation is refused.
- [ ] **BigBlueButton Dashboard (DEC-079):** the menu is BigBlueButton, then Free rooms, Meetings and Servers. Add the server first (Servers, Add server, paste the shared secret from `bbb-conf --secret` on the BBB host; it is never shown again). Then give each operator Role the portal permissions it needs: `ReadBbbServers`, `ManageBbbServers`, `ReadBbbRooms` (in the Default Channel: all sellers' rooms and meetings), `ManageBbbAllowance` (credit or add minutes). The superadmin has them all. Never give `ReadBbbServers`, `ManageBbbServers` or `ManageBbbAllowance` to a seller Role. **Seller view (DEC-080):** a seller owner Role carries `ReadBbbRooms` only, and it then sees just its own Channel's room and meetings. After deploying, run `reconcileSellerOwnerRoles` once so existing seller Roles gain it; the same run also restores any custom seller permission (enquiry, pickup, digital download, postpaid, review) that earlier runs failed to add, so check a seller account afterwards. A correction to a seller's minutes needs a written reason and is kept with the administrator's id.
- [ ] **BigBlueButton start, join and invite (DEC-084):** run the `bbb-room-invite` migration, then `reconcileSellerOwnerRoles` so seller Roles gain `ManageBbbRoom` (a seller then sees Start meeting, Join meeting and Create invite link under BigBlueButton, Free rooms). Set `STOREFRONT_URL` (already required): the invite link is `STOREFRONT_URL/bbb/join/<token>`, and the storefront page behind it exists since DEC-086 (no account needed). Suspended sellers are refused for start, join and invites, and their invited person sees only "not available". Confirm the proposed invite values (24 hours, 3 joins) with the owner.
- [ ] **Time zones (found 20 Dec 2026):** run the API server, the worker and PostgreSQL in the **same time zone**, and prefer UTC for all three (`TZ=UTC` for the server and worker processes, PostgreSQL `timezone = 'UTC'`). Vendure's own `createdAt` and `updatedAt` columns come from the database clock, while the BigBlueButton plugin writes `startedAt`, `scheduledEndAt` and the room availability window from the process clock, and the columns have no time zone. If the two differ, the Meetings page "Created" time is hours away from "Ends by" (on 20 Dec 2026 it was 5.5 hours early with a UTC database and an IST server). The end callback no longer depends on it (it writes its own receipt time), but other `createdAt` values and the Dashboard still do. Decide this before real data exists: changing the process time zone later re-reads every stored time. Check afterwards that a new meeting's "Created" is close to the wall clock. **Never run `npm run dev` or `vendure dev` on a host that is reachable from the internet:** dev mode keeps open CORS, no CSRF protection and the dev payment handler, and the log warns while the default superadmin password is still set; use `npm run build` then `npm run start`.
- [ ] **BigBlueButton completion (DEC-085):** run the `bbb-webhook-inbox` migration. To get BBB's end-of-meeting call, set `BBB_CALLBACK_BASE_URL` to the API's public https origin; BBB must be able to reach `GET /webhooks/bbb/meeting-ended` (the call carries a per-meeting token, so no firewall allowlist is needed for security). Without it, finished meetings are closed by the one-minute reconciliation job, up to a few minutes late. Watch the logs for `BBB reconciliation could not verify` (BBB unreachable or refusing; nothing was closed, and the reserved time stays counted) and `BBB end callback ... failed` (a saved callback that could not be processed 8 times). Until a real BBB server has answered `meetingEndedURL` and `getMeetingInfo` once from this code, treat completion as unverified (DEC-078, DEC-085).
- [ ] Delete any leftover `SELLER_REVIEW_RECIPIENTS` from the deployment environment (the handler is already removed; the variable is ignored)
- [ ] Verify production email delivery (`ses`/`smtp`) and reCAPTCHA v3 live-key scoring end-to-end
- [ ] Re-run `npm --workspace=apps/server exec -- vitest run --exclude '**/otp-concurrency.integration.spec.ts'` and record the actual pass count as release evidence
- [ ] Run a reconcile report: any Seller with more than one Channel (should be none)
- [ ] **Reviews (DEC-072):** run the `buyer-engagement-reviews` and `review-attendance-evidence` migrations, then the `reconcileSellerOwnerRoles` mutation so already-provisioned seller-owner Roles receive `ReadProductReviews`, `ModerateProductReviews` and `ReplyToProductReviews` (new sellers get them at provisioning). DEC-074 items 1, 2 and 4 (moderation scope, report threshold, edit and reject rules) are accepted (20 Dec 2026); the deletion and retention rule (item 3) still needs Legal before review **submission** is opened to real customers (enforced server-side by `REVIEWS_SUBMISSION_OPEN`, closed by default in production, DEC-095; it does not block showing already-approved reviews, which ADR-004 governs). To open it later: set `REVIEWS_SUBMISSION_OPEN=true`, restart, and expect a startup warning in production
- [ ] **Persistent asset storage (mandatory launch gate):** build and test S3-compatible asset storage (ADR-019 §2) before launch; until then uploaded images live on the server's local disk and are lost on redeploy. Test upload, read through `ASSET_URL_PREFIX`, redeploy, and restore Provider and delivery are decided (DEC-096): OCI Object Storage, Mumbai; private bucket; assets served through Vendure's `/assets` route, which Cloudflare may cache but must not bypass. Plan in AI-GUIDE Task 11.3; the live check, copy, Cloudflare rules, cutover, rollback and rotation steps are in [ASSET-STORAGE](ASSET-STORAGE.md). Record the live-check output (full PASS for the configured addressing style), the lifecycle and versioning confirmation, the full `verify` and `check-manifest` outputs with the archive and manifest checksums, the invalidation test and the smoke results there before ticking this item.
- [ ] **Real BBB completion evidence (mandatory launch gate):** one real BBB server must have answered `meetingEndedURL` and `getMeetingInfo` (the `notFound` case) from this code, and the result recorded in the decision register (DEC-085) Plan in AI-GUIDE Task 14.6 (DEC-096): three real-server runs; a `notFound` answer alone is not proof of billable completion.
- [ ] **Storefront start:** build with `npm run build:storefront` **while Vendure is running** (the build now stops with a clear message otherwise), start with `npm start`, and confirm a page loads with its images and CSS and that `/shop-api` still reaches Vendure through the rewrite. The old `.next/standalone` folder from earlier builds is unused and can be deleted
- [ ] **Ports and proxy:** `VENDURE_SERVER_PORT` (server) equals `VENDURE_INTERNAL_PORT` (storefront rewrites), and `TRUST_PROXY_HOPS` matches the real number of proxies (check one logged client IP)
- [ ] **Production runtime (ADR-019):** Redis provisioned with `noeviction` and AOF, server and worker run as separate processes, S3-compatible bucket created and credential limited to that bucket, existing assets copied under the same keys, old database job queue drained before the BullMQ cutover, alerts on Redis memory, queue depth, oldest waiting job, failed jobs and bucket errors, and a restore drill for Redis and the bucket
- [ ] Decide and document suspension behaviour: today it sets status + audit only (no session revocation / Role disabling)

*Proposed (after ADR-012 / ADR-011 / ADR-013 are accepted):*

- [ ] **Release gate G-STORE passed** (ADR-013): hostname mapping, cache isolation between two seller hosts, cart/session behaviour, no raw gateway paths on seller hosts, email links point at the originating host
- [ ] Seller deployment has no `VENDURE_CHANNEL_TOKEN` and no `NEXT_PUBLIC_VENDURE_CHANNEL_TOKEN`; an unmapped host returns 404 and produces no Vendure request in logs

- [ ] Seed the approved seller-category taxonomy (Facets, Collections, `SellerCategory` rows) via the reviewed bootstrap script or superadmin page
- [ ] Narrow the seller-owner Role (remove `*Catalog`, `*Collection`, `*Facet` write permissions) and run the Role reconcile for already-provisioned sellers **before** assigning any master Facet/Collection to a seller Channel
- [ ] Provision a test seller per category; confirm Facets (with values) and Collections are in the seller Channel and still in the default Channel
- [ ] On a seller host, cart/shipping/payment run in the mapped seller Channel; verify seller A's Order never offers seller B's shipping or payment methods
- [ ] Physical goods: StockLocation present, `trackInventory = TRUE` on goods variants, shipping explicitly configured, ship-from postal code set, one end-to-end test order through `Shipped` → `Delivered`
- [ ] Legal sign-off: GST/invoice, e-commerce consumer-rule display, returns policy, COD stance
