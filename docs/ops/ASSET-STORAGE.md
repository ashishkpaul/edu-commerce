# Asset storage runbook (S3-compatible, OCI Object Storage)

Owner: platform owner. Plan and decisions: DEC-096, AI-GUIDE Task 11.3, ADR-019 §2. Environment variables: [RUNBOOK](RUNBOOK.md) (`S3_*` row).

**Status.** The server stores assets in an S3-compatible bucket outside development (PR A). This page covers what the owner does around it (PR B): the live compatibility check on a test bucket, copying the existing assets, the Cloudflare rules, the cutover, the rollback, credential rotation and recovery. **Nothing here has been run against OCI yet and nothing authorises a production cutover by itself:** the launch gate in the RUNBOOK checklist stays open until the owner has recorded the results below.

**Rules for every step**

- Credentials go only into a file on the server (the server `.env`, or a temporary env file outside the repository with `chmod 600`), never into chat, a commit, a ticket or a log. The check scripts print no secret, no endpoint, no bucket name and no SDK error message, so their output is safe to paste for review.
- The bucket stays **private**. Do not make it public, do not create pre-authenticated requests for it, and do not point any hostname (Cloudflare or other) at it. Assets are read only through Vendure's `/assets` route.
- The application credential reads and writes objects in its own bucket. It does not create buckets and has no policy rights.

## 1. What the owner prepares in OCI

Do this for a **test bucket** first, then again for the production bucket. Use separate buckets and separate credentials.

1. Create the bucket in `ap-mumbai-1`, visibility **private**. The OCI S3 compatibility page notes that OCI has no global bucket namespace and that the bucket scope can be set to **REGION** to enforce regional uniqueness; follow your own naming convention.
2. Create a group or user for the application and a Customer Secret Key for it (an Access Key and a Secret Key, both needed by the application; the secret is shown once). Write an IAM policy that lets that group read, create, overwrite and delete **objects in this bucket only**, and inspect the bucket (the server's startup probe is `HeadBucket`). Give it no right to create or delete buckets or to change policies. Take the exact policy verbs from the OCI documentation when you write it; this repository does not guess them.
3. Find the S3 compatibility endpoint for the region. According to the OCI page [Object Storage Amazon S3 Compatibility API](https://docs.oracle.com/iaas/Content/Object/Tasks/s3compatibleapi.htm) (checked 22 Dec 2026), path-style access uses `https://<namespace>.compat.objectstorage.<region>.oci.customer-oci.com` and virtual-hosted style uses `https://vhcompat.objectstorage.<region>.oci.customer-oci.com`; the page says both styles are supported, that the region should be set to the real OCI region identifier, and that AWS Signature V2 is not supported. Copy the endpoint from the console or that page when you do this; the hostname format has changed before.
4. Recommended on both buckets: a lifecycle rule that aborts incomplete multipart uploads, and object versioning so that a mistaken delete can be undone.

## 2. The live compatibility check (test bucket only)

The script runs the same calls Vendure's S3 strategy makes: the startup `HeadBucket`; a write with the SDK's default checksum settings (what the server uses) and with checksums only when required; head, read-back and byte comparison; content type and metadata; a key with spaces, brackets, `+` and non-ASCII letters; "missing file reads as missing"; deleting a file that is not there (including the backslash form Vendure also deletes); a 12 MiB multipart upload through the same `lib-storage` Vendure uses; an aborted multipart upload leaving nothing behind; a wrong secret being refused; a missing bucket reporting an error; and **unsigned requests being refused** (the bucket is private). It writes only under `live-check/<run id>/` in the bucket, never lists objects, and deletes everything it wrote.

1. Create a temporary file outside the repository, for example `~/s3-test.env`, `chmod 600`, with the **test** bucket's settings:

   ```
   S3_BUCKET=<test bucket name>
   S3_REGION=ap-mumbai-1
   S3_ENDPOINT=<the compatibility endpoint from step 1.3>
   S3_FORCE_PATH_STYLE=true
   S3_ACCESS_KEY_ID=<test credential>
   S3_SECRET_ACCESS_KEY=<test credential secret>
   ```

2. From the repository root on the host (after `npm install`):

   ```
   S3_LIVE_CHECK_CONFIRM_BUCKET=<the same test bucket name> \
     npm run s3:live-check -w server -- --env-file ~/s3-test.env
   ```

   The confirmation variable must equal `S3_BUCKET`; it is a deliberate second typing of the bucket name so that a production bucket is not tested by accident.
3. Run it again with `S3_FORCE_PATH_STYLE=false` and the matching virtual-hosted endpoint, so the choice of addressing style is evidence. Keep whichever style passes; if both pass, path-style is the simpler one.
4. Paste the output (it contains no secrets) for review. Then delete the env file.

**Reading the result.** `RESULT: PASS` means every required check passed. Lines marked `WARN` do not fail the run but need a decision:

| Line | Meaning |
|---|---|
| FAIL, write with the SDK default checksum settings | The provider rejects the newer SDK checksum headers. The run reports whether "checksums only when required" works. If so, the fix is a small follow-up change in `asset-storage.config.ts` (`requestChecksumCalculation: 'WHEN_REQUIRED'`); report it, do not work around it on the host. |
| WARN, startup probe | The credential may not inspect the bucket. Files still work, but at every start Vendure then tries to create the bucket and, when that fails, logs the error `Could not find nor create the S3 bucket`. Grant the inspect right instead. |
| FAIL, unsigned request refused | The bucket or an object is publicly readable. Stop and fix the visibility before anything else. |
| WARN, aborted multipart upload | Add the lifecycle rule from step 1.4. |
| FAIL, cleanup | Some test files may remain under `live-check/`; delete that prefix in the console. |

**Not covered by the script** (record them separately): that the credential cannot create buckets or change policies (check the IAM policy), the Cloudflare rules (section 4) and the lifecycle and versioning settings.

Optional smoke test on a scratch server (never production): start the server with `APP_ENV=production` and the test-bucket settings, upload an image in the Dashboard, open it through `https://<host>/assets/...`, and confirm the boot log shows no bucket error.

## 3. Copying the existing assets

Existing assets sit in `apps/server/static/assets` (`source/` and `preview/` folders) and the database stores identifiers relative to `ASSET_URL_PREFIX`. **Every object must keep exactly its current key**, so no identifier changes. The resized-image `cache/` folder is not copied; Vendure rebuilds it.

The tool `npm run s3:assets -w server -- <mode> --local-dir <assets folder> --env-file <file>` has four modes. It prints counts only unless you add `--show-keys` (at most 50 keys, for your own terminal; file names can be personal, so do not paste them).

| Mode | What it does |
|---|---|
| `verify` | Read-only. For every local file: the object exists, has the same size and the same SHA-256 (`--sample N` hashes N random files instead of all). |
| `copy` | Uploads local files that are missing in the bucket, with their content type. Never deletes, never overwrites a different object unless you add `--overwrite`, skips objects that already match in size, so it is safe to run again. Needs `S3_ASSETS_COPY_CONFIRM_BUCKET` equal to `S3_BUCKET`. |
| `pull` | The reverse, for rollback and restore drills: downloads objects that are missing locally. Never overwrites or deletes a local file, skips `live-check/`, refuses keys that would leave the target folder. Needs a credential that may list the bucket. |

Rehearse the whole procedure first against the **test bucket** and a copy of the assets folder, including a `pull` into an empty folder followed by `verify` on that folder. Record the counts.

Before the production copy, check the local tree: the tool warns about file names containing a backslash or control character (Vendure has a legacy Windows-style key form, so such names must be understood before the copy), and compare `Local files` with the number of Asset rows in the Dashboard.

## 4. Cloudflare rules for `/assets`

Assets are served by Vendure at `https://core.saa9vi.com/assets/...`, reading from the private bucket. Vendure sends `Cache-Control: public, max-age=15552000` (180 days) on the files it serves, as observed on the scratch server. Cloudflare may cache that route; it must never be given a way to reach the bucket.

1. Add a cache rule for requests whose hostname is `core.saa9vi.com` and whose path starts with `/assets/`: eligible for cache, edge and browser TTL following the origin's `Cache-Control`. Leave everything else on the host (`/admin-api`, `/shop-api`, `/dashboard`, `/graphiql`) uncached.
2. Keep the query string in the cache key (the default). Resized variants (`?preset=tn`, `?w=...`) are different cache entries.
3. Test with `curl -sI https://core.saa9vi.com/assets/<an existing key>` twice: the first response may show `cf-cache-status: MISS`, the second `HIT` with an `Age` header; `content-type` must be the image type; a missing key must be `404` and must not be cached as a success. Repeat for a `?preset=tn` URL.
4. **Invalidation.** An asset deleted or replaced in Vendure can still be served from the edge for up to 180 days. When an asset must disappear quickly (a mistaken upload, a takedown), purge its URL in Cloudflare after deleting it in the Dashboard. Record that step in the support procedure.
5. Confirm no DNS record, tunnel route, redirect or Worker points at the bucket's endpoint and that the bucket has no public visibility. The live check already proves unsigned requests to the bucket are refused.

## 5. Cutover (production, owner-run, after review of PR A and PR B)

Preconditions: the live check passed on the test bucket; the rehearsal copy verified; the Cloudflare rules tested; a backup exists (below); the owner has approved the cutover for a stated time window. Assets uploaded during the window must not be lost, so uploads are paused for it.

1. **Backup.** Archive the production `apps/server/static/assets` folder (for example `tar czf assets-before-s3-<date>.tgz`) and record its checksum. Keep it for at least 30 days after the cutover.
2. **Create the production bucket and credential** (section 1), private, separate from the test bucket.
3. **First copy while live:** `copy` then `verify` (write the production settings into a temporary env file; unset the confirmation variable afterwards).
4. **Short upload pause:** stop the server and worker (or tell sellers not to upload). Run `copy` again (it uploads only the difference) and `verify` with no `--sample`. Continue only on `RESULT: PASS`.
5. **Switch:** add the `S3_*` settings to the server `.env` (`ASSET_URL_PREFIX` does not change), update to the release containing PR A, run `npm run build`, and start **both** the server and the worker. The boot must show no bucket error. A missing setting stops the server with a message naming the variable; production never falls back to local disk.
6. **Smoke test.** Open three known existing assets through `https://core.saa9vi.com/assets/...` and compare their SHA-256 with the backup copies; open a product page and a seller logo on the storefront; upload a new image in the Dashboard, read it back, delete it; check the Cloudflare `MISS` then `HIT`; confirm the Asset count is unchanged by the smoke upload and delete.
7. Record the date, the `verify` counts and the smoke results next to the launch-gate item in the RUNBOOK checklist and in DEC-096's follow-up. Only then tick the gate.

## 6. Rollback

The production build no longer serves assets from local disk, so rolling back means returning to the previous release **and** making sure the assets folder holds every file.

- **Before any new upload after the cutover:** stop server and worker, deploy the previous release (the one before PR A), restore `static/assets` from the backup if it was touched, start both. Nothing else changes in the database.
- **After new uploads exist only in the bucket:** run `pull` into the assets folder first (it adds the missing files and never overwrites), then `verify` against the bucket, then deploy the previous release. Keep the bucket; do not delete it until the next cutover attempt has been decided.
- A failed smoke test in step 5.6 is handled the same way; the backup makes it a few minutes' work.

## 7. Credential rotation

Rotate on a schedule the owner sets, immediately if a credential was shown anywhere it should not have been (chat, a log, a screenshot), and before go-live for any credential used during development and testing.

1. In OCI, create a second Customer Secret Key for the application user (a user can hold only a limited number of keys; delete an unused one first if needed).
2. Put the new Access Key and Secret in the server `.env`, restart the server and the worker.
3. Smoke test: read an existing asset, upload and delete one test asset.
4. Delete the old key in OCI. Confirm the application still reads and writes.
5. The test-bucket credential is separate: delete it when the check work is finished.

## 8. Monitoring and recovery

- **Alert on** storage errors in the server and worker logs (Vendure logs `Could not find nor create the S3 bucket` at startup when the bucket cannot be inspected, and `Got undefined Body for ...` or an SDK error when a read fails; watch for `AccessDenied`, `InvalidAccessKeyId`, `SignatureDoesNotMatch` and `NoSuchKey` for keys that should exist) and on a rising count of `404` from `/assets`. ADR-019 lists "bucket errors" among the alerts to configure.
- **Restore drill** (before launch, then at an interval the owner sets): `pull` the production bucket into an empty scratch folder on another machine with a read-only credential, `verify` that folder against the bucket, and open a few files. With object versioning on, also restore one deleted test object from a previous version and record how.
- **Capacity and cost** are watched in the OCI console; the application does not limit uploads by storage use.
- If the bucket is unreachable, product images and seller logos return errors while checkout and everything else keep working; Cloudflare may still serve cached copies. Restore the credential or the network path rather than switching storage back on the fly.
