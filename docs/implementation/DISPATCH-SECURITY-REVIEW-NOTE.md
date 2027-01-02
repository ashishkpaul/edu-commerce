# Dispatch and Driver Platform: Security review note (request signing and handover verifier)

**Status:** Draft of 1 January 2027; **the owner's Security sign-off was recorded on 2 January 2027 (section 0, DEC-117).** **Documentation only.** Section 0 records the owner-approved defaults for request signing (the Driver Platform's DP-04) and the handover verifier; sections 1 and 2 keep the original questions and proposals as background. No code is authorised. The Stage 0 freeze still waits on Partner #1 OTP ownership, the Driver Platform's ADR-001 ratification and the env var names, so C2b and PR D stay blocked until each has its own approved plan.
**Sources:** Saa9vi's `signing/hmac-signing.ts` (provisional scheme `v1`), ADR-017 section 8.1, and the Driver Platform's `docs/api/CONTRACT-v1-CANDIDATE.md` sections 4 and 5 (candidate, not frozen), read at commit `c7be830`.

## 0. Security sign-off recorded (DEC-117, 2 January 2027)

The repository owner, **acting as Security reviewer (no external audit has been performed)**, confirmed the following defaults on 2 Jan 2027. Sections 1 and 2 below are the review questions and proposals that led here; where they differ, this section governs. Documentation only: it authorises no code, no real secrets, no deployment and no shared-database migration. C2b and PR D still need their own plan and the owner's explicit approval.

**Request signing (the Driver Platform's DP-04)**
- HMAC-SHA256, compared with `crypto.timingSafeEqual`.
- Five dot-separated segments: `<keyId>.<timestamp>.<method>.<path-with-canonical-query>.<sha256-hex-of-raw-body>`. Method upper-case. Path exactly as sent (no normalisation); if a query exists, `?` plus the parameters sorted by key then value with uppercase percent-encoding; no trailing `?`. Body digest is lowercase SHA-256 hex of the exact wire bytes, never re-serialised JSON.
- `X-Timestamp` is ten-digit Unix seconds, maximum skew 300 s. `X-Key-Id` selects the key; an unknown id is refused generically without listing valid keys. `Idempotency-Key` is not in the signed string (it is protected through `dispatchRequestId` in the signed body).
- Header: `X-Signature: v1=<64 lowercase hex>` on both repositories. Saa9vi's provisional signer already sends this form; the Driver Platform draft moves from plain hex to the `v1=` prefix (a change in that repository).
- Two independent key pairs, outbound (Saa9vi to Driver Platform) and inbound (Driver Platform to Saa9vi), never shared. Each side accepts current plus previous during rotation. Secrets are at least 32 random bytes, held in a secret manager, validated at startup, never in the database or logs. **The exact outbound and inbound env var names are not decided:** they must be confirmed in the C2b plan and approved by the owner (as DEC-105 did) before any coding.
- Rotation every 90 days; emergency revocation target at most one hour.
- Scopes: the outbound key covers only the four `/api/integration/v1/*` routes; the inbound key covers only the single Saa9vi events endpoint. (The inbound endpoint presumes the signed-push event delivery, which is still listed as proposed in the alignment page and is not decided here.)
- Replay store in PostgreSQL: `eventId` for inbound events; `Idempotency-Key` plus raw-body hash for outbound. Redis stays reserved for ephemeral presence.

**Handover verifier (unblocks the Driver Platform's PR 3 design)**
- Custody: Option A. A dedicated 32-byte random pepper per environment, separate from the signing keys, in a secret manager on both sides, never in the database or logs. The owner or Operations still has to name the provisioning and hand-off procedure before any real secret is created.
- `verifier = HMAC-SHA256(pepper, msg)`, 64 lowercase hex, where `msg` is the UTF-8 string `"saa9vi-handover-v1" 0x1F deliveryId 0x1F verifierGeneration 0x1F saltHex 0x1F code` (`0x1F` the ASCII unit separator). `verifierGeneration` is a base-10 integer string without leading zeros; `saltHex` is 32 lowercase hex characters (16 random bytes); `code` is six ASCII digits.
- `algorithmLabel` is `hmac-sha256-pepper-v1` (replacing the fixture's `DEMO_ONLY_PENDING_APPROVED_KDF`). At most two label versions are live during a rotation; issued codes verify under their original label until they expire. Rotation every 90 days, and immediately (new label and secret) on a suspected leak.
- Five wrong entries lock the delivery for 15 minutes; the lock is delivery-wide and is not reset by a resend. Comparison is constant-time. Operations staff and riders never see the plaintext code, salt or verifier.
- Retention: purge or null verifier rows 30 days after a terminal state, aligned with the Driver Platform's proposed DP-10. **Still subject to Legal sign-off.**

**Still not authorised:** Partner #1 OTP ownership (default Saa9vi-owned, ADR-017 section 8.1) must be confirmed before the Driver Platform's PR 3 and before CONTRACT-v1 is frozen; ratification of the Driver Platform's own ADR-001 (DP-01) is separate; `503 LIVE_INTEGRATION_DISABLED` stays enforced; no real secrets, deployments or DP-11a migrations.

## 1. Request signing

### 1.1 The two sides do not match today

| | Saa9vi provisional (`hmac-signing.ts`, C1) | Driver Platform candidate (section 4) |
|---|---|---|
| Signed string | `<timestamp>.<rawBody>` | `<keyId>.<timestamp>.<method>.<path-with-canonical-query>.<sha256-hex-of-raw-body>` |
| Signature header | `x-signature: v1=<64 hex>` | `X-Signature` lowercase hex (no prefix stated) |
| Other headers | `x-key-id`, `x-timestamp`, `idempotency-key` | `X-Key-Id`, `X-Timestamp` |
| Clock skew | 300 s | 300 s |
| Replay protection | timestamp window (inbound event-id inbox is designed for PR D, not built) | "atomic replay protection" (not specified) |
| Keys | the env names on record list one signing secret plus `_PREVIOUS`; separate keys per direction are not yet decided on this side | separate outbound and inbound pairs, dual-key rotation |

The Driver Platform's string is stronger: it binds the method, path and query, so a signed `create` cannot be replayed against `cancel` or another delivery's path. Saa9vi's string covers only the timestamp and body.

### 1.2 Proposal for Security to confirm

1. HMAC-SHA256 over the Driver Platform's five-segment string `<keyId>.<timestamp>.<method>.<path-with-canonical-query>.<sha256 hex of the exact raw body>` (the path and canonical query are ONE segment, joined with `?` when a query exists; see the two byte-layout questions in section 1.3), compared in constant time. Saa9vi changes its signer, verifier and the fake driver to this string in the C2b preparation (one place, `signing/`, with its own tests).
2. Exact rules to pin down: method upper-case; path exactly as sent, no normalisation; the canonical query is built from the decoded pairs, sorted by key and then by value (so duplicate keys, for example `a=2&a=1`, become `a=1&a=2`), percent-encoded with uppercase hex, and empty when absent; the body digest is over the bytes on the wire, never a re-serialised object; timestamps are ten-digit Unix seconds; signature encoding is lowercase hex with a fixed `v1=` prefix so a future scheme can coexist (Security to choose prefix or none, then both sides copy it).
3. Two independent key pairs: Saa9vi to Driver Platform commands, and Driver Platform to Saa9vi events. One secret is never used in both directions. Secrets are at least 32 random bytes, generated by a secret manager, never in the database, never in logs.
4. Rotation with `current` and `previous` accepted for a bounded overlap. Key ids in the header select the key; an unknown key id is refused without revealing which keys exist.
5. Replay: a timestamp outside 300 seconds is refused; within the window, an event id (inbound) or `Idempotency-Key` plus payload hash (outbound) is stored and a repeat is answered from the store, not reprocessed.
6. Credential scopes: the outbound key may call only the four integration endpoints; it cannot read partner dashboards. The inbound key can only post events to one Saa9vi endpoint. A revocation target time (for example "within one hour") should be named.
7. Secrets are read only from configuration (`DISPATCH_LOCAL_HUB_SIGNING_SECRET` and `..._PREVIOUS` are the names already on record, nothing implemented), validated at startup, never defaulted.
   **Proposal, not decided:** because item 3 requires separate keys per direction, once Security approves that, the single `DISPATCH_LOCAL_HUB_SIGNING_SECRET` and `..._PREVIOUS` names on record would be split into outbound and inbound names (for example `DISPATCH_LOCAL_HUB_OUTBOUND_SIGNING_SECRET[_PREVIOUS]` and `DISPATCH_LOCAL_HUB_INBOUND_SIGNING_SECRET[_PREVIOUS]`, with matching key ids). Env names need the owner's approval, as DEC-105 did for the current ones; nothing is implemented.

### 1.3 Two byte-layout questions both repositories must answer identically

Both repositories must copy the answers verbatim, because a one-character difference makes every signature fail. Security (or the owner, if Security delegates) should answer each in one line:

- **(a) Segment count.** The Driver Platform draft has **five** dot-separated segments, with `<path-with-canonical-query>` as a single segment. An earlier reading of it, and an earlier version of this note, treated the path and the canonical query as two separate segments, which makes **six**. Proposed answer: five segments, the path and canonical query together as one segment formed as `<path>?<canonical query>` when a query exists and `<path>` alone when it does not (no trailing `?`). The question is one of fact: which string do the two sides sign? A literal, unencoded `?` is **forbidden inside `<path>`** (a `?` in a path must be sent as `%3F`); the first `?` therefore always starts the query, and five segments stay unambiguous. A request whose raw path contains `?` beyond the query separator is refused before signing is checked.
- **(b) Signature encoding.** Saa9vi's provisional signer sends `x-signature: v1=<64 lowercase hex>`. The Driver Platform draft says lowercase hex with no prefix. Options: plain lowercase hex (simplest, matches the draft) or a fixed `v1=` prefix (lets a future scheme coexist). Proposed answer: keep a single fixed `v1=` prefix on both sides only if Security wants future algorithm agility; otherwise plain lowercase hex. Either way one side changes, and the fixtures on both sides must show the same header bytes.

Also pin down in the same answer: header name case (HTTP headers are case-insensitive; the fixtures use `X-Key-Id`, `X-Timestamp`, `X-Signature`), and whether `Idempotency-Key` is signed (it is not part of the string today; it is protected because the body carries `dispatchRequestId`).

### 1.4 Questions for Security
- Confirm the string, the query canonicalisation and the encoding, or state the changes, and answer the two byte-layout questions in section 1.3 (segment count, signature prefix).
- Does Security want a sha256 body digest (proposed) or the raw body in the signed string?
- Required revocation time and rotation interval?
- Is a replay store in PostgreSQL acceptable, or does Security want Redis with expiry?

## 2. Handover verifier

### 2.1 What is already designed (ADR-017 section 8.1, owner-accepted)

Saa9vi generates a six-digit code with `crypto.randomInt` when pickup is confirmed, shows it to the buyer on the order page and by email (no SMS, so no sender registration), keeps it encrypted at rest with an expiry and attempt count, and sends the Driver Platform only an HMAC-SHA256 of the code with a per-delivery salt and a server-side secret. The rider's app never holds the code or the hash. The Driver Platform verifies what the rider types, with at most 5 wrong entries, then a 15-minute lock; a resend bumps `verifierGeneration` and never resets the counter or lock. Guest buyers get the code by email only.

Channel choice (email and the authenticated order page, not SMS) is therefore already the design, not a new proposal. Guard rails to confirm with it: the order page shows the code only to the authenticated buyer who owns the order; it appears only while the delivery is active and disappears on handover, cancel or return; it is never in logs, seller-visible emails or operations screens; a buyer who orders for someone else must share the code themselves, which the delivery email should say.

### 2.2 The open problem: who holds the secret

There are only 1,000,000 six-digit codes. A leaked hash is therefore reversible offline in seconds unless the attacker also lacks a secret. ADR-017 has Saa9vi compute the HMAC with a secret, but the Driver Platform must recompute the same HMAC when the rider enters the code, so **both sides need the same secret**. That is undefined today.

Options:
- **A. Shared verifier secret (the ADR-017 default).** A dedicated secret, separate from the signing keys, held in each side's secret manager and never in the database. Saa9vi sends `verifier = HMAC(secret, salt || code)`, `salt`, `verifierGeneration` and an `algorithmLabel`. The Driver Platform recomputes. A leak of either database alone is safe; a leak of either side's secret plus a verifier is not. Rotation: new secret versions are introduced with a new `algorithmLabel`; codes already issued verify under their label until they expire (codes are short-lived).
- **B. Remote check.** The Driver Platform never holds a secret; it calls a Saa9vi endpoint with the rider's entry, and Saa9vi compares and returns yes or no. One owner of the secret and one place that counts attempts. Cost: a live dependency on Saa9vi at the moment of handover, new inbound surface on Saa9vi, and a policy for when Saa9vi is unreachable (block handover or fall back to an operator override).
- **C. Asymmetric or other schemes.** Not proposed: a six-digit secret gains nothing from them unless a server-side secret stays secret.

Recommendation (for Security to accept or overturn): **A**, with a dedicated pepper per environment, 32 random bytes, in a secret manager on both sides, rotated on a fixed interval and on any suspected leak, plus a memory-hard KDF layered on top only if Security wants defence in depth. The rider app and every API that serves it must never return the verifier, the salt or the code.

### 2.3 Questions for Security
1. A or B? If A, who generates the pepper and how is it handed to the other side?
2. Rotation interval and the emergency-rotation procedure; how many `algorithmLabel` versions may be live at once.
3. The exact byte layout. **Proposal, for Security to confirm or replace:** bind the verifier to the delivery and the generation so a hash cannot be replayed for another delivery or an older code: `verifier = HMAC-SHA256(pepper, "saa9vi-handover-v1" 0x1F deliveryId 0x1F verifierGeneration 0x1F saltHex 0x1F code)`, where `0x1F` is the ASCII unit separator, `deliveryId` is the Driver Platform's delivery reference exactly as sent, `verifierGeneration` is the decimal integer without padding, `saltHex` is 16 random bytes as 32 lowercase hex characters, the same encoding as the Driver Platform candidate's `saltHex` field (its schema accepts 16 to 128 hex characters; Security should pin the exact length), and `code` is the six ASCII digits. Each component is validated not to contain `0x1F`. The output is the full 32-byte digest as lowercase hex. The fixed first string is the domain-separation label and is also the `algorithmLabel` carried in the request, so a later scheme uses a new label.
4. Lock and attempt limits: confirm 5 wrong entries then 15 minutes, counted per delivery and not reset on resend.
5. Whether operations staff may ever view a code (ADR-017 says no).
6. Retention of verifier rows after a terminal status.

## 3. Open items this note does not settle

Partner #1's answer on who owns OTP generation (default: Saa9vi, ADR-017 section 8.1; if the partner must generate its own code the verifier design changes), the Driver Platform's ADR-001 ratification, the coordinate source (Legal), and the pilot mode (supervised offers or waiting for automated dispatch). Phone forms are settled for pilot v1 in DEC-114.
