# RMED HSE Security Specification

## Data Invariants
1. Every worker document in `workers/{workerCode}` and its matching `publicCards/{workerCode}` uses the normalized uppercase `code` (`^[A-Z0-9_\-]+$`) as its document ID, keeping QR lookups at 1 Firestore read.
2. Sensitive PII (`nationalId`, `phone`, `emergency`, `kin`, `health`, `notes`) lives exclusively in admin-only `workers/{workerCode}` and never appears in `publicCards/{workerCode}` or `publicCards/{workerCode}/records/{recordId}`.
3. Public QR scans can only fetch a single `publicCards/{workerCode}` document (`get`) and list records scoped under that specific existing badge card (`publicCards/{workerCode}/records`); blanket collection listing of `publicCards`, `workers`, or `records` is denied for unauthenticated users.
4. Only verified HSE administrators (`mzain.hse@gmail.com` with `email_verified == true` or a document under `admins/{uid}`) may create, update, or delete workers, records, or QR settings.
5. All `createdAt` and `updatedAt` fields must equal `request.time`; `createdBy`, `code`, and `workerCode` are immutable after creation.
6. Document IDs are strictly validated against `^[a-zA-Z0-9_\-]+$` (max 64 chars), and every string/integer field has explicit type and size bounds (blocking base64 blobs inside `photoUrl`).

## Dirty Dozen Test Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated `get` on `/workers/RM-9751` (PII leak attempt).
2. Unauthenticated `list` on `/publicCards` (worker scraping attempt).
3. Non-admin authenticated user creating `/workers/RM-1001`.
4. Admin email spoof with `email_verified: false` reading `/workers/RM-9751`.
5. Creating `/workers/RM-1002` with shadow field `isVerified: true`.
6. Creating `/publicCards/RM-1002` containing PII field `nationalId`.
7. Creating `/workers/RM-1003` with `photoUrl` containing a `javascript:` URI or > 2048 chars.
8. Creating `/workers/RM-1004` with client-forged `createdAt` != `request.time`.
9. Updating `/workers/RM-9751` to mutate immutable `code` or `createdBy`.
10. Creating `/records/rec1` referencing non-existent `workerCode: "FAKE-999"`.
11. Creating `/records/rec2` with invalid `kind: "arbitrary"` or negative `quantity: -5`.
12. Creating a document with an oversized junk ID (> 64 chars or containing spaces/symbols).
