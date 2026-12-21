# ADR-019 — Production Runtime Infrastructure: Redis Job Queue, Object Storage and Scaling Prerequisites

**Status:** Accepted (direction); hosting choices and the items in Open gates are for Operations  
**Date:** 11 December 2026  
**Owners:** Architecture / Engineering / Operations  
**Releases:** Before the first production launch; required before ADR-017 dispatch, handover-code and webhook jobs go live  
**Extends:** [ARCHITECTURE.md](../architecture/ARCHITECTURE.md) §13 (no in-memory queue or dev fallbacks in production)  
**Related:** [ADR-008](ADR-008-seller-onboarding-auto-provision.md) (OTP email jobs), [ADR-015](ADR-015-seller-compliance-and-operational-standards.md) (scheduled metrics jobs), [ADR-017](ADR-017-automated-fulfilment-integration.md) (dispatch jobs, inbox worker, personal data)

---

## Context

The server is configured today with Vendure's defaults for background work and files:

| Concern | Today (`apps/server/src/vendure-config.ts`) | Consequence in production |
|---|---|---|
| Job queue | `DefaultJobQueuePlugin.init({ useDatabaseForBuffer: true })`, jobs stored in the SQL database | Works, but the workers poll the database (Vendure's default is every 200 ms) and every queue adds load to the database that also serves orders |
| Asset files | `AssetServerPlugin` writing to `static/assets` on the server's local disk | Files vanish with a container and are not shared between instances |
| Cache and sessions | Vendure's default (per process) | Not shared if a second server instance is added |
| Rate-limit counters | In-memory `Map` in `MarketplaceRateLimitGuard` | Per process; reset on restart; multiplied by the number of instances |

The scaffold already hints at the direction: the generated `docker-compose.yml` labels its Redis service "RECOMMENDED (especially for production)".

Jobs now carry more than before. Beyond email, ADR-017 adds dispatch jobs, the inbound-event worker and handover-code delivery, and ADR-015 adds nightly metric jobs. Those handle personal data (addresses, phones) and money-adjacent state, so where a job lives, how long its payload stays, and what happens if the queue store is lost all matter.

### What Vendure's own documentation says (read 11 Dec 2026)

| Topic | Source | Fact |
|---|---|---|
| BullMQ plugin | [BullMQJobQueuePlugin](https://docs.vendure.io/current/core/reference/core-plugins/job-queue-plugin/bull-mqjob-queue-plugin) | A drop-in replacement for `DefaultJobQueuePlugin`; BullMQ is installed separately (`bullmq@^5.4.2`); `DefaultJobQueuePlugin` is removed from `plugins`; jobs live in Redis and are pushed to workers, so there is no database polling. Completed and failed jobs are removed after 30 days or 5,000 jobs by default (`removeOnComplete`, `removeOnFail` accept `count` and `age`); `prefix` defaults to `bull` |
| BullMQ options | [BullMQPluginOptions](https://docs.vendure.io/current/core/reference/core-plugins/job-queue-plugin/bull-mqplugin-options) | `connection`, `queueOptions`, `workerOptions`, `concurrency` (default 3, number or per-queue function), `setRetries`, `setBackoff` (default exponential, 1000 ms), `setJobOptions` (since 3.2.0) |
| Default queue | [DefaultJobQueuePlugin](https://docs.vendure.io/current/core/reference/typescript-api/job-queue/default-job-queue-plugin) | Stores jobs in a `job_record` table; `pollInterval` default 200 ms; concurrency default 1; "polling can add significant database load" with many queues; `useDatabaseForBuffer` is recommended for production |
| Scaling | [Horizontal scaling](https://docs.vendure.io/current/core/deployment/horizontal-scaling) | The queue must be external (database default or BullMQ), BullMQ "much more efficient" and recommended for production; the cache must be external (`DefaultCachePlugin` or `RedisCachePlugin`); from v3.1 sessions use that cache; all instances need the same cookie secret; Channel and Zone data are cached in memory for 30 seconds by default |
| S3 storage | [S3 asset storage](https://docs.vendure.io/current/core/how-to/s3-asset-storage), [S3AssetStorageStrategy](https://docs.vendure.io/current/core/reference/core-plugins/asset-server-plugin/s3asset-storage-strategy) | `configureS3AssetStorage` from `@vendure/asset-server-plugin`, passed as `storageStrategyFactory`; needs `@aws-sdk/client-s3` and `@aws-sdk/lib-storage`; config fields `credentials`, `bucket`, `nativeS3Configuration`, `nativeS3UploadConfiguration`; works with S3-compatible services (MinIO, Cloudflare R2, DigitalOcean Spaces and others) by setting `endpoint` and usually `forcePathStyle: true`; the guide's example falls back to local disk when `S3_BUCKET` is unset |
| BullMQ operations | [BullMQ: going to production](https://docs.bullmq.io/guide/going-to-production) | Redis `maxmemory-policy` must be `noeviction` ("the only setting that guarantees the correct behavior"); enable AOF persistence (typically every second) and benchmark it; workers need `maxRetriesPerRequest: null` (the default); attach `error` handlers to queues and workers |

Two documentation inconsistencies were noticed and are handled in Validation: the plugin page shows `workerOptions.concurrency` while the options page lists a top-level `concurrency`, and the S3 strategy page mixes AWS SDK v2 and v3 type names. The installed package's types are the authority.

---

## Decision

### 1. Job queue: BullMQ on Redis in production

1. **Production uses `BullMQJobQueuePlugin`; `DefaultJobQueuePlugin` is removed there.** BullMQ is added as a dependency together with `@vendure/job-queue-plugin` at the same version as the other Vendure packages. Local development may keep the default queue when no Redis is configured; **CI runs the BullMQ path** so the two never diverge unnoticed.
2. **Redis settings (operations requirement):** `maxmemory-policy noeviction`; AOF persistence with one-second fsync, benchmarked before launch; password and TLS where the network is not private; reachable only from the server and worker; a per-environment `prefix` (for example `saa9vi-prod`) so environments can never consume each other's jobs even if a Redis is shared by mistake.
3. **Server and worker run as separate processes** (`start:server` and `start:worker`, both already in `package.json`), so job work never competes with request handling and the worker scales on its own.
4. **Retry and removal defaults:** keep BullMQ's exponential backoff from 1,000 ms; set retry counts per queue with `setRetries` (provider calls and webhook processing get more attempts than email). Set `removeOnComplete` to 24 hours and `removeOnFail` to 7 days, **not** the 30-day default, so a payload never outlives the personal-data rules in ADR-017 §8.2. These are starting values, tuned from the pilot.
5. **Job payloads carry identifiers, not personal data.** A job holds ids such as `fulfillmentId` or `dispatchRequestId`; the worker loads addresses, phones and coordinates from the database when it runs. Where a payload must carry a secret it stays encrypted, as the OTP email already is (ADR-008, AES-256-GCM).
6. **Redis is a delivery mechanism, never the record.** Durable state (`DispatchRequest`, the inbound inbox, ledger rows, `SellerApplication`) lives in PostgreSQL. If Redis is lost, a scheduled reconciliation task finds database rows that are still `QUEUED` or unprocessed past a threshold and enqueues them again. Every job is idempotent (already required by ADR-017 principle 4), because BullMQ retries.
7. **Workers handle errors loudly:** `error` handlers on queues and workers log connection problems; the process does not crash on a Redis blip.
8. **Cutover.** Jobs already waiting in the old database queue are not read by BullMQ, so the old queue is drained before switching: stop accepting traffic, let the worker finish, switch, restart. The `job_record` table is left in place and dropped in a later migration.

### 2. Asset storage: S3-compatible object storage in production

1. `AssetServerPlugin` gets `storageStrategyFactory: configureS3AssetStorage(...)` in production, with `@aws-sdk/client-s3` and `@aws-sdk/lib-storage` installed. Provider (AWS S3, Cloudflare R2, DigitalOcean Spaces or other S3-compatible) is an Operations choice; the code uses `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`, `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE`. These names deliberately do not reuse the `AWS_*` variables the email transport already uses (RUNBOOK).
2. **No silent fallback.** The Vendure guide's example uses local disk when `S3_BUCKET` is unset. In production that would quietly write to disposable storage, so `validateRequiredProdEnv()` requires the S3 variables and startup fails without them. Local disk stays the default only when `APP_ENV=dev`.
3. **Least privilege.** The storage credential can read, write and delete objects in the one bucket; it cannot create buckets or change policy. The bucket is created by infrastructure, not at application start.
4. **Public and private data are separate.** The asset bucket holds public catalogue images only, served under `ASSET_URL_PREFIX` (already required in production) behind the CDN. Anything private, such as seller or rider identity documents if they are ever stored, goes in a different private bucket accessed by signed requests and never through this plugin's public path.
5. **Existing local assets are copied** to the bucket under the same keys before cutover, and the cutover is rehearsed in staging with a check that existing product images still resolve.

### 3. Before running more than one server instance

Launch may run **one** server instance and one worker. Before a second server instance is added, all of the following are done:

1. **Shared cache.** `RedisCachePlugin` (named by Vendure's scaling guide) replaces the default per-process cache, which also moves sessions onto Redis from Vendure 3.1. The cookie secret is already a single shared environment variable.
2. **Rate limiting.** `MarketplaceRateLimitGuard` keeps its counters in a per-process `Map`; with N instances each user effectively gets N times the limit, and counters reset on restart. The security-critical limits (OTP attempts) are already persisted in the database (ADR-008); the per-IP and per-email buckets move to Redis, with the Cloudflare edge limits (DEC-028) as the first line meanwhile.
3. **Channel cache delay.** Vendure caches Channel and Zone data in memory for 30 seconds by default. On a multi-instance deployment a newly provisioned seller Channel can be unknown to another instance for up to that long, which matters for host-to-Channel resolution (ADR-013). Either accept and document the delay, or shorten the TTL in `EntityOptions`.
4. **Scheduled tasks.** Whether `DefaultSchedulerPlugin` runs each task once across several workers must be confirmed against the Vendure reference before a second worker is started (Open gates).

### 4. Operations and monitoring

The runbook gains a section covering: Redis memory against its limit (with `noeviction`, a full Redis makes enqueueing fail instead of dropping data, so alert well before the limit), queue depth and age of the oldest waiting job, failed-job count by queue, worker liveness, bucket errors and storage growth, and a restore drill for Redis (AOF) and for the bucket. The metrics source is chosen when the monitoring stack is chosen; BullMQ exposes the counts.

**Application alerts (added 12 Dec 2026, DEC-066).** Alerts that come from domain events (a dispatch that failed after retries, a payment inbox row out of attempts, a settlement held by the ADR-022 invariant, a low platform Razorpay balance) are a separate stream from these infrastructure metrics. They are routed by rules declared in `vendure-config.ts` that subscribe to events the plugins publish, and are sent through a queued job per notifier (webhook, email). Rules L1 to L7 and the catalogue of alerts the ADRs already require are in [PLUGIN-ROADMAP §3.8](../implementation/PLUGIN-ROADMAP.md).

### 5. Configuration and environment

The production environment check (`assertProdEnv()` in `infrastructure/production-env.ts`, DEC-093) additionally requires `REDIS_HOST` (and `REDIS_PASSWORD` unless the network is private by policy). It does **not** yet require the S3 variables in section 2, because the S3 storage strategy is not built; add them to the check in the same change that builds it (a mandatory launch gate, 20 Dec 2026). Values are passed into the plugins through `init()` options, read in `vendure-config.ts` only, as the project rules require.

---

## Alternatives considered

- **Stay on `DefaultJobQueuePlugin`.** Supported by Vendure and acceptable for a small pilot, and it needs no extra service. Rejected as the production target because Vendure's own scaling guide recommends BullMQ, the 200 ms polling adds load to the database that serves orders, and dispatch and webhook jobs will raise the volume. It remains a valid fallback until Redis is provisioned.
- **Shared network disk (NFS or a mounted volume) for assets.** Rejected: a single point of failure that every instance depends on, with slow metadata operations, when object storage is the standard answer and Vendure supports it.
- **Keeping queue state only in Redis.** Rejected for anything that affects money, dispatch or compliance; see decision 1.6.
- **A custom `JobQueueStrategy`.** Rejected: no need when two supported strategies exist.
- **Redis for everything now (cache, rate limits).** Deferred to section 3: not needed with one server instance, and each added Redis use raises what a Redis outage can break.
- **Letting jobs keep personal data for the BullMQ default 30 days.** Rejected: it would contradict the 30-day purge in ADR-017 §8.2 for failed jobs and exceed it for no benefit.

---

## Consequences

- Two new production dependencies to operate: Redis and an object store. Each needs backup, monitoring and a restore drill.
- A Redis outage stops background work (emails, dispatch, webhook processing) but not browsing or checkout; the reconciliation task lets queued work resume without loss.
- New dependencies: `bullmq`, `@vendure/job-queue-plugin`, `@aws-sdk/client-s3`, `@aws-sdk/lib-storage` (versions pinned to the Vendure release in use).
- Code that creates jobs must use identifier-only payloads and idempotent handlers; reviews check this (AI-GUIDE checklist).
- The first multi-instance deployment has a defined checklist (section 3) instead of surprises.

---

## Validation

- **Startup:** with `APP_ENV` not `dev`, the server refuses to start without Redis and S3 variables; with them set it starts and processes a test job.
- **Parity:** the integration suite that covers email, dispatch and inbox jobs runs against a real Redis in CI.
- **Durability:** killing Redis during a run and restarting it (AOF on) loses no database-backed work: the reconciliation task re-enqueues `QUEUED` dispatch rows and unprocessed inbox events, and no duplicate rider or consignment is created.
- **Eviction:** the production Redis reports policy `noeviction`.
- **Payload hygiene:** inspecting a stored dispatch job and a failed job shows ids only, no address, phone or coordinates; a completed job is gone after its retention.
- **Concurrency option:** the installed plugin's TypeScript types are checked for where `concurrency` is set (top level versus `workerOptions`). *Checked 13 Dec 2026 against `@vendure/job-queue-plugin` 3.8.2: `concurrency` is a top-level option, while `removeOnComplete`, `removeOnFail` and `prefix` belong in `workerOptions`, and `prefix` also in `queueOptions`; the config sets both prefixes.*
- **Assets:** upload, read-back through `ASSET_URL_PREFIX`, deletion, and existing images after cutover; the credential cannot create a bucket or change policy.
- **Scale-out drill (before a second instance):** rate limits hold across instances; a session created on one instance is valid on the other; a new Channel is resolved within the documented delay.

---

## Open gates

| Gate | Owner | Blocks |
|---|---|---|
| Redis hosting: managed or self-hosted, single node or highly available, region, backups, who is on call | Operations | Production launch |
| Object storage: **provider and region decided 21 Dec 2026 (OCI Object Storage, Mumbai, DEC-096); the bucket is private and assets are served through Vendure's `/assets` route**, so no CDN in front of the bucket is needed (Cloudflare may cache the `/assets` route). Still open: bucket layout, lifecycle, cost and the Cloudflare cache rules | Operations | Production launch |
| Confirm `DefaultSchedulerPlugin` behaviour with more than one worker against the Vendure reference | Engineering | Running a second worker |
| Confirm the `RedisCachePlugin` reference (options, required packages) at the installed Vendure version | Engineering | Running a second server instance |
| Retention values for completed and failed jobs, tuned from pilot volume | Engineering / Legal | Widening the pilot |
| Monitoring stack and alert routing for the metrics in section 4, and the destination (chat, email, pager) and on-call owner for application alerts | Operations | Production launch |
