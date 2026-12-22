# Asset storage runbook (S3-compatible, OCI Object Storage)

Owner: platform owner. Plan and decisions: DEC-096, AI-GUIDE Task 11.3, ADR-019 §2. Environment variables: [RUNBOOK](RUNBOOK.md) (`S3_*` row).

**Status.** The server stores assets in an S3-compatible bucket outside development (PR A). This page covers what the owner does around it (PR B): the live compatibility check on a test bucket, copying the existing assets, the Cloudflare rules, the cutover, the rollback, credential rotation and recovery. **Nothing here has been run against OCI yet and nothing authorises a production cutover by itself:** the launch gate in the RUNBOOK checklist stays open until the owner has recorded the results below.

**This is a data migration, not a configuration change.** A release containing PR A (merged as #68) stores assets only in the bucket and refuses to start without the `S3_*` settings, so the release and the asset copy must be switched together (section 5). Do not deploy that release to production before the copy has been verified. Until the cutover is accepted and the rollback period (section 6) is over, nobody deletes or edits the local `static/assets` folder or the backup archive.

**Rules for every step**

- Credentials go only into a file on the server (the server `.env`, or a temporary env file outside the repository with `chmod 600`), never into chat, a commit, a ticket or a log. The check scripts print no secret, no endpoint, no bucket name and no SDK error message, so their output is safe to paste for review.
- The bucket stays **private**. Do not make it public, do not create pre-authenticated requests for it, and do not point any hostname (Cloudflare or other) at it. Assets are read only through Vendure's `/assets` route.
- The application credential reads and writes objects in its own bucket. It does not create buckets and has no policy rights.

## 1. What the owner prepares in OCI

Do this for a **test bucket** first, then again for the production bucket. Use separate buckets and separate credentials.

1. Create the bucket in `ap-mumbai-1`, visibility **private**. The OCI S3 compatibility page notes that OCI has no global bucket namespace and that the bucket scope can be set to **REGION** to enforce regional uniqueness; follow your own naming convention.
2. Create a group or user for the application and a Customer Secret Key for it (an Access Key and a Secret Key, both needed by the application; the secret is shown once). Write an IAM policy that lets that group read, create, overwrite and delete **objects in this bucket only**, and inspect the bucket (the server's startup probe is `HeadBucket`). Give it no right to create or delete buckets or to change policies. Take the exact policy verbs from the OCI documentation when you write it; this repository does not guess them.
3. Find the S3 compatibility endpoint for the region. According to the OCI page [Object Storage Amazon S3 Compatibility API](https://docs.oracle.com/iaas/Content/Object/Tasks/s3compatibleapi.htm) (checked 22 Dec 2026), path-style access uses `https://<namespace>.compat.objectstorage.<region>.oci.customer-oci.com` and virtual-hosted style uses `https://vhcompat.objectstorage.<region>.oci.customer-oci.com`; the page says both styles are supported, that the region should be set to the real OCI region identifier, and that AWS Signature V2 is not supported. Copy the endpoint from the console or that page when you do this; the hostname format has changed before.
4. On the production bucket, configure and then confirm in the console: a lifecycle rule that aborts incomplete multipart uploads, and object versioning so that a mistaken delete can be undone. Recommended on the test bucket too.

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
3. Run it again with `S3_FORCE_PATH_STYLE=false` and the matching virtual-hosted endpoint, so the choice of addressing style is evidence. **The result you accept must be a full `PASS` for the addressing style you will configure, including the two privacy checks.** If both styles pass, path-style is the simpler one.
4. Paste the output (it contains no secrets) for review. Then delete the env file.

**Reading the result.** `RESULT: PASS` means every required check passed (the startup `HeadBucket` is required: a credential that cannot inspect the bucket makes Vendure try to create it at every start, which is not acceptable for production). Lines marked `WARN` do not fail the run but need a decision:

| Line | Meaning |
|---|---|
| FAIL, write with the SDK default checksum settings | The provider rejects the newer SDK checksum headers. The run reports whether "checksums only when required" works. If so, the fix is a small follow-up change in `asset-storage.config.ts` (`requestChecksumCalculation: 'WHEN_REQUIRED'`); report it, do not work around it on the host. |
| FAIL, startup probe (`HeadBucket`) | The credential may not inspect the bucket (or the endpoint, region or bucket name is wrong). Files could still work, but at every start Vendure would try to create the bucket and, when that fails, log the error `Could not find nor create the S3 bucket`. Grant the inspect right instead; the run does not pass until it works. |
| FAIL, unsigned request refused: "public" | The bucket or an object is publicly readable. Stop and fix the visibility before anything else. |
| FAIL, unsigned request: "inconclusive" | Either no signed request to the same URL succeeded to compare with (fix the other failures first), or the answer was neither an authorization denial (401/403) nor a plain "not found" (404): a redirect or a server error. Do not accept it; report the status. |
| PASS with "HTTP 404 ... the same URL answered the signed request with HTTP 200" and an INFO line "Privacy calibration needed" | The provider hides private objects behind a 404 (this is what OCI's compatibility endpoint did on 22 Dec 2026). The URL asked for is the one the SDK just used successfully with the signature, so the 404 is not a wrong address. But a 404 would also be the answer if this endpoint never serves anonymous requests, in which case the check could not notice a public bucket. Do the calibration below once. |
| WARN, aborted multipart upload | Add the lifecycle rule from step 1.4. The check itself needs permission to list incomplete uploads and is only a sample: the lifecycle rule must also be confirmed independently, see below. |
| FAIL, cleanup | Some test files may remain under `live-check/`; delete that prefix in the console. |

**Privacy calibration (once, on the TEST bucket only, when the output shows "Privacy calibration needed").** The test bucket holds only random bytes written and deleted by the check.

1. In the OCI console set the test bucket's visibility so that objects are publicly readable (the exact setting name is in the console; do not touch the production bucket).
2. Rerun the check. The two privacy lines must now **FAIL** with "the bucket or object is public". That proves the check can see a public bucket on this endpoint.
3. Set the bucket back to **private** immediately and rerun: the privacy lines pass again (404).
4. Paste both outputs. If step 2 still shows 404, the compatibility endpoint cannot reveal public exposure, and the check proves nothing about privacy on OCI: then the evidence for the production bucket is the console (Visibility = Private, no pre-authenticated requests listed) read back and recorded by the owner, plus an unsigned request to the native Object Storage URL for an object in the test bucket while public (it should succeed) and after making it private (it should not). Report which of these you see; the check will be adjusted to the evidence.

**Not covered by the script** (record each separately before the cutover): that the credential cannot create buckets or change policies (read the IAM policy back), the Cloudflare rules (section 4), and **the lifecycle rule that aborts incomplete multipart uploads and the versioning setting, confirmed in the OCI console for the production bucket** (note the rule and who checked it). The aborted-upload line above is not a substitute.

Optional smoke test on a scratch server (never production): start the server with `APP_ENV=production` and the test-bucket settings, upload an image in the Dashboard, open it through `https://<host>/assets/...`, and confirm the boot log shows no bucket error.

## 3. Copying the existing assets

Existing assets sit in `apps/server/static/assets` (`source/` and `preview/` folders) and the database stores identifiers relative to `ASSET_URL_PREFIX`. **Every object must keep exactly its current key**, so no identifier changes. The resized-image `cache/` folder is not copied; Vendure rebuilds it.

The tool `npm run s3:assets -w server -- <mode> --local-dir <assets folder> [--env-file <file>]` has five modes. It prints counts only unless you add `--show-keys` (at most 50 keys, for your own terminal; file names can be personal, so do not paste them).

| Mode | What it does |
|---|---|
| `verify` | Read-only. For every local file: the object exists, has the same size and the same SHA-256. It hashes **every** file unless `--sample N` is given. A sampled run prints its seed (repeat it with `--seed`), says `Full SHA-256 comparison: NO`, and its result says it is rehearsal evidence only. **Cutover evidence is always a full run without `--sample`.** |
| `copy` | Uploads local files that are missing in the bucket, with their content type. Never deletes. An object that already exists is skipped only when its **SHA-256 equals the local file's**; a different object, of any size, is a conflict and is left as it is unless you add `--overwrite`. It is safe to run again (it downloads existing same-size objects to compare them, so a rerun costs time on a large bucket). Needs `S3_ASSETS_COPY_CONFIRM_BUCKET` equal to `S3_BUCKET`. |
| `pull` | The reverse, for rollback and restore drills: downloads objects that are missing locally. Each file is written to a temporary file in its own folder, checked for its full length, and then linked into place without replacing anything, so an interrupted run leaves no partial asset. Never overwrites or deletes a local file. Refuses keys that are not plain relative paths (`..`, `//`, a backslash, a leading `/`) and never passes through a symbolic link. It downloads `live-check/` keys like any other and warns when it sees them (`--skip-live-check` skips them on request). Needs a credential that may list the bucket. A killed run may leave `.<name>.pull-<id>.tmp` files; they are ignored by the other modes and can be deleted. |
| `manifest` | Writes a SHA-256 manifest of the folder (`--out <file>`, a new file, mode 0600, never overwritten) and prints the manifest's own checksum. Needs no S3 settings. The manifest lists file names, so keep it with the backup and do not paste it into chat. |
| `check-manifest` | Compares a folder with a manifest (`--manifest <file>`): files missing, files changed, files not in the manifest. Needs no S3 settings. After a rollback the files not in the manifest are the uploads made since the cutover (expected); `--strict` fails on them, which is what you want when restoring into a clean folder. |

Rehearse the whole procedure first against the **test bucket** and a copy of the assets folder: `manifest`, `copy`, a full `verify`, then `pull` into an **empty** folder and `check-manifest --strict` of that folder against the original manifest. Record the counts and the manifest checksum.

Before the production copy, check the local tree: the tool warns about file names containing a backslash or control character (Vendure has a legacy Windows-style key form, so such names must be understood before the copy), and compare `Local files` with the number of Asset rows in the Dashboard.

## 4. Cloudflare rules for `/assets`

Assets are served by Vendure at `https://core.saa9vi.com/assets/...`, reading from the private bucket. Vendure sends `Cache-Control: public, max-age=15552000` (180 days) on the files it serves, as observed on the scratch server. Cloudflare may cache that route; it must never be given a way to reach the bucket.

1. Add a cache rule for requests whose hostname is `core.saa9vi.com` and whose path starts with `/assets/`: eligible for cache, edge and browser TTL following the origin's `Cache-Control`. Leave everything else on the host (`/admin-api`, `/shop-api`, `/dashboard`, `/graphiql`) uncached.
2. Keep the query string in the cache key (the default). Resized variants (`?preset=tn`, `?w=...`) are different cache entries.
3. Test with `curl -sI https://core.saa9vi.com/assets/<an existing key>` twice: the first response may show `cf-cache-status: MISS`, the second `HIT` with an `Age` header; `content-type` must be the image type; a missing key must be `404` and must not be cached as a success. Repeat for a `?preset=tn` URL.
4. **Invalidation, tested end to end** (do it once on the real host before launch, with a throwaway asset, and record the results). Upload an image in the Dashboard, fetch its `/assets/...` URL twice until you see `cf-cache-status: HIT`; delete the asset in the Dashboard and fetch again: it will usually still be served from the edge (up to 180 days), which is the reason this procedure exists; purge that URL in Cloudflare and fetch again: it must now be `404` and the `404` must not be cached as a success. If the Dashboard can replace an asset's file in place, repeat with a replacement and confirm the new bytes appear after the purge (compare SHA-256). Write the purge step into the support procedure for takedowns and mistaken uploads.
5. Confirm no DNS record, tunnel route, redirect or Worker points at the bucket's endpoint and that the bucket has no public visibility. The live check already proves unsigned requests to the bucket are refused.

## 5. Cutover (production, owner-run, after review of PR A and PR B)

Preconditions, all recorded: the live check passed on the test bucket for the configured addressing style; the privacy calibration is done on the test bucket and the production bucket's console visibility is recorded as Private with no pre-authenticated requests (section 2); the lifecycle and versioning settings are confirmed in the console (section 2); the rehearsal (section 3) passed including the restore into an empty folder; the Cloudflare rules and the invalidation test (section 4) are done; the owner has approved the cutover for a stated time window. Assets uploaded during the window must not be lost, so uploads are stopped for it.

**Retain, until the rollback period is over and the owner has accepted the result:** a complete archive of the local assets folder, its SHA-256 manifest (from `manifest`) and the archive's own checksum, the final `copy` and `verify` outputs (counts), and the result of a tested restore of the archive into a clean folder (`check-manifest --strict`). Keep the local `static/assets` folder itself untouched and read-only after the cutover.

1. **Create the production bucket and credential** (section 1), private, separate from the test bucket, with the lifecycle and versioning settings.
2. **First copy while live:** `copy`, then a full `verify` (use a temporary env file with the production settings; unset `S3_ASSETS_COPY_CONFIRM_BUCKET` afterwards). This is a trial run, not the evidence.
3. **Stop all writers.** Stop the server **and** the worker (both can write assets: Dashboard uploads, imports, customer avatars) and confirm it: no `node`/Vendure process of this application is running (`ps`, or the process manager's status), and nothing listens on the server port (`ss -ltn`). Also tell sellers that uploads are paused. From this point the local folder must not change.
4. **Freeze the evidence:** archive the local `static/assets` folder (`tar czf assets-before-s3-<date>.tgz`), record the archive's checksum, run `manifest --out <file>` and record the manifest checksum, and store the archive and manifest outside the application folder. Restore the archive into a clean folder and run `check-manifest --strict` on it (the tested restore).
5. **Final copy and full verification:** run `copy` again (it uploads only the difference and reports conflicts), then `verify` **with no `--sample`**. Continue only on `RESULT: PASS` with `Full SHA-256 comparison: yes`, no conflicts and no errors. Compare `Local files` with the number of Asset rows in the Dashboard. Run `check-manifest` on the live folder once more: it must show no change since step 4.
6. **Switch:** add the `S3_*` settings to the server `.env` (`ASSET_URL_PREFIX` does not change), update to the release containing PR A, run `npm run build`, and start **both** the server and the worker. The boot must show no bucket error. A missing setting stops the server with a message naming the variable; production never falls back to local disk.
7. **Smoke test.** Open three known existing assets through `https://core.saa9vi.com/assets/...` and compare their SHA-256 with the manifest entries; open a product page and a seller logo on the storefront; upload a new image in the Dashboard, read it back, delete it; check the Cloudflare `MISS` then `HIT`; confirm the Asset count is unchanged by the smoke upload and delete.
8. Record the date, the `verify` and `check-manifest` outputs, the archive and manifest checksums and the smoke results next to the launch-gate item in the RUNBOOK checklist and in DEC-096's follow-up. Only then tick the gate.

## 6. Rollback

The production build no longer serves assets from local disk, so rolling back means returning to the previous release **and** making sure the assets folder holds every file it must.

- **Before any new upload after the cutover:** stop server and worker (and confirm both are stopped, as in step 5.3), deploy the previous release (the one before PR A), check the local folder with `check-manifest` against the cutover manifest (it must show nothing missing or changed; if it does, restore from the archive), start both. Nothing else changes in the database.
- **After new uploads exist only in the bucket:** stop server and worker, run `pull` into the assets folder (it adds the missing files and never overwrites or deletes), then run `check-manifest` against the cutover manifest: **nothing may be missing or changed**, and the files not in the manifest are exactly the uploads made since the cutover (compare their count with the Dashboard's Asset count minus the count at the cutover). Then run `verify` (full) to confirm the local folder matches the bucket, and only then deploy the previous release. Keep the bucket; do not delete it until the next cutover attempt has been decided.
- A failed smoke test in step 5.7 is handled the same way; the archive and manifest make it a few minutes' work.
- Do not delete or modify the local folder, the archive or the manifest until the owner has accepted the cutover and the rollback period (set by the owner, at least the 30 days of the archive's retention) has passed.

## 7. Credential rotation

Rotate on a schedule the owner sets, immediately if a credential was shown anywhere it should not have been (chat, a log, a screenshot), and before go-live for any credential used during development and testing.

1. In OCI, create a second Customer Secret Key for the application user (a user can hold only a limited number of keys; delete an unused one first if needed).
2. Put the new Access Key and Secret in the server `.env`, restart the server and the worker.
3. Smoke test: read an existing asset, upload and delete one test asset.
4. Delete the old key in OCI. Confirm the application still reads and writes.
5. The test-bucket credential is separate: delete it when the check work is finished.

## 8. Monitoring and recovery

- **Alert on** storage errors in the server and worker logs (Vendure logs `Could not find nor create the S3 bucket` at startup when the bucket cannot be inspected, and `Got undefined Body for ...` or an SDK error when a read fails; watch for `AccessDenied`, `InvalidAccessKeyId`, `SignatureDoesNotMatch` and `NoSuchKey` for keys that should exist) and on a rising count of `404` from `/assets`. ADR-019 lists "bucket errors" among the alerts to configure.
- **Restore drill** (before launch, then at an interval the owner sets): `pull` the production bucket into an empty scratch folder on another machine with a read-only credential, run `verify` (full) on that folder against the bucket, and open a few files. After the cutover, compare the restored folder with the cutover manifest using `check-manifest` (the uploads made since then are the expected extras). With object versioning on, also restore one deleted test object from a previous version and record how.
- **Capacity and cost** are watched in the OCI console; the application does not limit uploads by storage use.
- If the bucket is unreachable, product images and seller logos return errors while checkout and everything else keep working; Cloudflare may still serve cached copies. Restore the credential or the network path rather than switching storage back on the fly.
