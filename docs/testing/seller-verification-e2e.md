# Seller Email Verification — Manual E2E Test Script

**Task:** Phase 1 / Task 1.1  
**Date run:** 5 December 2026  
**Transport:** AWS SES (`ap-south-1`, `saa9vi.com` verified domain)  
**Result:** PASS on registration + email delivery + token verification; BLOCKED on activation (see §Critical finding)

---

## Prerequisites

### Reset database and start server

```bash
# 1. Drop and recreate the database
PGPASSWORD=prod_vendure_password psql -h localhost -U prod_vendure_user -d postgres \
  -c "DROP DATABASE IF EXISTS prod_vendure_db;" \
  -c "CREATE DATABASE prod_vendure_db OWNER prod_vendure_user;"

# 2. Apply schema
cd apps/server
npx vendure migrate -r

# 3. Seed initial data (zones, countries, GST, payment, shipping)
npx ts-node --transpile-only src/populate.ts

# 4. Start dev server
npm run dev:server
# Wait for: [Vendure Server] now running on port 3000
```

### Get the default channel token (regenerated on each fresh DB)

```bash
curl -s -X POST http://localhost:3000/admin-api \
  -H 'Content-Type: application/json' \
  -d '{"query":"mutation { login(username: \"superadmin\", password: \"superadmin\") { ... on CurrentUser { channels { token } } } }"}' \
  -c /tmp/e2e-admin.jar
```

Export the token: `export TOKEN=<value from channels[0].token>`

---

## Step 1 — Register a seller

```bash
curl -s -X POST http://localhost:3000/shop-api \
  -H 'Content-Type: application/json' \
  -H "vendure-token: $TOKEN" \
  -d '{
    "query": "mutation { registerMarketplaceSeller(input: {
      businessName: \"Geetu Academy\",
      firstName: \"Geetu\",
      lastName: \"Kpaul\",
      emailAddress: \"geetu.kpaul@gmail.com\",
      contactPhone: \"+919000000001\",
      password: \"TestPass123!\"
    }) { sellerId sellerName readiness { status emailVerified } } }"
  }'
```

**Expected:**
```json
{ "sellerId": "2", "sellerName": "Geetu Academy", "readiness": { "status": "PENDING_CONTACT_VERIFICATION", "emailVerified": false } }
```

✅ **PASS**

---

## Step 2 — Verify email arrives via SES

Check `geetu.kpaul@gmail.com` inbox (or any verified SES identity).

**Expected header checks:**
- `DKIM: pass` on both `saa9vi.com` and `amazonses.com`
- `SPF: pass` from `ap-south-1.amazonses.com`
- `DMARC: pass`
- `From: Saa9vi <noreply@saa9vi.com>`
- Subject: `Welcome to Saa9vi Marketplace - Verify Your Email Address`
- Verification link: `https://storefront.saa9vi.com/verify-email?token=<64-hex>`

**Body checks:**
- Raw token in URL (not encrypted) — confirms worker-side decryption fix
- Branded header "Saa9vi Marketplace"
- Footer: recipient email + `© 2026 Saa9vi. All rights reserved.` — confirms partial vars fix

✅ **PASS** — email delivered 5 Dec 2026 from `76.223.180.19` (ap-south-1 SES)

---

## Step 3 — Verify the email token

Extract the raw token from the link, then:

```bash
curl -s -X POST http://localhost:3000/shop-api \
  -H 'Content-Type: application/json' \
  -H "vendure-token: $TOKEN" \
  -d '{"query":"mutation { verifySellerEmailToken(token: \"<RAW_TOKEN>\") { status emailVerified phoneVerified canPublishListings } }"}'
```

**Expected:**
```json
{ "status": "CONTACT_VERIFIED", "emailVerified": true, "phoneVerified": false, "canPublishListings": false }
```

✅ **PASS** — verified against token from live SES email to `geetu.kpaul@gmail.com`

Admin verification queue after email verification (`sellerVerificationQueue`):
```json
{ "status": "CONTACT_VERIFIED", "emailVerified": true, "phoneVerified": false,
  "canPublishListings": false, "canUseBbb": false,
  "canAcceptPrepaidPayments": false, "canAcceptPostpaidEnquiries": false }
```

Dashboard `/marketplace/verification` reflects "Email Verified" for the seller.

---

## Step 4 — Negative tests

### Token reuse
```bash
# Same token again
```
**Expected:** `USER_INPUT_ERROR: "Verification token is invalid or has expired."`  
✅ **PASS**

### Bogus token
```bash
-d '{"query":"mutation { verifySellerEmailToken(token: \"deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef\") { status } }"}'
```
**Expected:** same `USER_INPUT_ERROR`  
✅ **PASS**

---

## Critical finding — BLOCKED at CONTACT_VERIFIED

The flow cannot proceed to `ACTIVE` while phone OTP is deferred:

**Root cause** (`seller-verification.service.ts` ~line 497):
```ts
if (nextEmailVerified && nextPhoneVerified) {
    nextStatus = this.options.requireManualReviewBeforeActive
        ? SellerStatus.PENDING_REVIEW
        : SellerStatus.ACTIVE;
} else if (nextEmailVerified || nextPhoneVerified) {
    nextStatus = SellerStatus.CONTACT_VERIFIED;   // ← stuck here
}
```

**Admin override also blocked** — `approveSeller` admin mutation returns:
> `"Seller cannot be activated until both contact email and phone are verified."`

**Decision needed before Phase 2:** treat email-only verification as sufficient for auto-provision (the ADR-008 intent). Fix: either drop the `nextPhoneVerified` gate from the status transition while phone OTP is deferred, or add a `requirePhoneVerification` option (default `false` until Phase 2 reintroduces phone OTP).

This is expected — Phase 2 replaces the whole provision-first flow with `SellerApplication` → email OTP → auto-provision.

---

## Summary

| Check | Result |
|---|---|
| DB reset + migrate + populate | ✅ |
| `registerMarketplaceSeller` → `PENDING_CONTACT_VERIFICATION` | ✅ |
| SES delivery (DKIM/SPF/DMARC pass, branded HTML) | ✅ |
| Raw token in link (worker-side decryption) | ✅ |
| Footer vars (`recipientEmail`, `currentYear`) | ✅ |
| `verifySellerEmailToken` → `CONTACT_VERIFIED` | ✅ |
| Token reuse rejected | ✅ |
| Bogus token rejected | ✅ |
| Dashboard queue reflects `emailVerified: true` after verification | ✅ |
| `CONTACT_VERIFIED` → `ACTIVE` | ❌ BLOCKED (phone gate, expected) |
| Admin `approveSeller` override | ❌ BLOCKED (same gate) |

**Status:** Implemented (email flow). Not Tested (full activation path — blocked by phone gate, unblocked in Phase 2).
