# FHIR Lab Integration Review — 2026-09-01

> **Targeted re-run of the 2026-08-01 review**, at HEAD `478b98b`, scoped to one thing the prior
> review structurally could not cover.
>
> `c7c28e6` (2026-06-20, *"perf(fhir): chunk lab-sync writes into batched transactions (with per-row
> fallback)"*) extracted **`importObservations`** out of `syncLabResults`. The 2026-08-01 prompt
> refresh marked prompt 41 "clean" and did not absorb it: the prompt's citations for this file were
> stale by −60/+119 lines, and `importObservations` was named nowhere in the prompt library. It is
> named in **zero** of the 28 existing reviews. Prompt 41 gained a four-check section for it on
> 2026-09-01; this review is the first time that code has been reviewed.
>
> Scope: the new import-path section, plus the audit-parity checks that touch it. OAuth/PKCE, SSRF
> allowlisting, token encryption and LOINC mapping were re-verified against corrected citations but
> not re-derived — the prior review's findings there still stand.

**Posture:** Sandbox — no GCP (billing disabled ~2026-07-12; no deployment target, founder-only data) — per [OPEN_FINDINGS.md](../OPEN_FINDINGS.md) §Posture
**Code state:** `docs/prompt-library-and-doc-refresh-2026-08-01` @ `478b98b`; `labSyncService.ts` unchanged since `5e067db` (2026-07-14)
**Ledger read at:** `478b98b`

> **Feature-gate note.** Quest FHIR is **off by default** — `QUEST_FHIR_CLIENT_ID` is empty, and
> `questSMARTConfig` throws when it is unset (`backend/src/services/fhir/labSyncService.ts:57-59`).
> Every finding below is therefore unreachable until the integration is configured. This is the same
> basis on which the ledger holds OF-18 and OF-19 at Low.

## Summary

| Severity | New | Already in ledger |
|---|---|---|
| Critical | 0 | 0 |
| High | 0 | 0 |
| Medium | 1 | 0 |
| Low | 3 | 3 |
| Dormant (launch checklist) | 0 | 0 |

Three of the four new findings are in the previously-unreviewed import path. None is a PHI-exposure
or authz defect; they are failure-handling and observability defects that become materially worse the
moment this feature is enabled against a real provider.

The Medium (F-4) is **not new code** — it was raised as F-1 of the 2026-06-16 review, is still true
at HEAD, and **never entered the ledger**. It is reported as new because the ledger is the
authoritative list and does not contain it; see F-4's ledger check.

## New findings

### F-1 — The per-row fallback amplifies a systemic failure into N transactions, and discards the reason — **Low**

- **Location:** `backend/src/services/fhir/labSyncService.ts:596-611`
- **Observation:** When a chunk transaction fails, the handler assumes the cause is **one bad row**
  and retries every reading in the chunk in its own transaction. That assumption is never tested. A
  chunk can equally fail for a *systemic* reason — the 30s interactive-transaction timeout
  (`:589`), pool exhaustion, a lost connection, or an RLS denial of exactly the OF-25/OF-26 class. In
  every one of those cases the retry loop will also fail for all 50 rows, so one failed transaction
  becomes **51**. Across a full sync bounded by the 20-page `collectAllPages` cap, a systemic failure
  turns a single fault into up to one transaction per observation, sequentially.
- **Compounding it, the chunk error is thrown away.** The handler is a bare `} catch {` at `:596` —
  no binding, no log, no audit field. The only surviving trace is the per-row messages pushed at
  `:608`, so a systemic fault presents as N identical row errors with the actual first cause absent.
- **Impact under the current posture:** none realized — the feature is unconfigured, and a sandbox
  sync is founder-initiated. Deployed against Cloud SQL, the amplification is a self-inflicted
  connection storm on the exact path that is already failing.
- **Fix:** bind the chunk error (`} catch (chunkErr) {`), log it once with `logger.warn` and the
  chunk index, and **stop falling back after the first per-row failure that carries the same error
  shape** — or simply abort the remaining chunks once K consecutive rows fail, since at that point
  the one-bad-row hypothesis is disproven. Retaining the chunk error also makes F-2 fixable.
- **Evidence:**
  ```ts
  // Source: backend/src/services/fhir/labSyncService.ts:596-602
  } catch {
    // Chunk tx failed (one bad row aborts the whole tx). Retry each reading in
    // its own tx so only the genuinely-bad row is dropped, not the chunk.
    for (const item of chunk) {
      try {
        await withRLSTransaction(userId, async (tx) => {
          await upsertBiomarkerReading(tx, userId, item.payload);
  ```
- **Ledger check:** searched `OPEN_FINDINGS.md` for `importObservations`, `chunk`, `IMPORT_CHUNK_SIZE`
  and `per-row` — no match. OF-18 ("FHIR sync has no page/byte budget") is adjacent but distinct: it
  concerns how much is *fetched*, not how a *write* failure is handled.

### F-2 — A fully-failed import is recorded as a clean sync — **Low**

- **Location:** `backend/src/services/fhir/labSyncService.ts:325-333` and `:336-344`
- **Observation:** After `importObservations` returns, the connection row is updated with
  `syncStatus: 'idle'`, **`syncError: null`** and `lastSyncAt: new Date()` (`:326-331`) on the
  success path — which is reached whenever the *outer* sync did not throw, including when every
  single reading was skipped by the fallback. The `SYNC` audit row written immediately after carries
  only `imported`, `skipped` and `unmappedCount` (`:336-343`); the `errors` array is **not** included.
  Because the M17 BATCH `logCreate` is gated on `imported > 0` (`:296`), a totally failed import
  writes no CREATE row either.
- **Net effect:** a sync in which all N readings failed is, server-side, indistinguishable from a
  sync that legitimately had nothing to import. `syncError: null` actively asserts the opposite of
  what happened, and it is the field an operator would check first.
- **Impact under the current posture:** none realized. At launch this is the difference between
  noticing a broken lab integration and not — and it sits directly beneath OF-12 ("no breach-detection
  alerting or error-tracking SDK"), which is the ledger item that would otherwise catch it.
- **Fix:** carry the count forward. Set `syncError` to a capped summary when `errors.length > 0`, and
  add `errorCount: errors.length` to `auditMeta` at `:336-343`. Both are one-line changes and neither
  puts PHI in the audit row — counts only, per the existing metadata discipline.
- **Evidence:**
  ```ts
  // Source: backend/src/services/fhir/labSyncService.ts:326-332
  data: {
    syncStatus: 'idle',
    syncError: null,
    lastSyncAt: new Date(),
    lastImportedCount: imported,
  },
  ```
- **Ledger check:** searched for `syncError`, `syncStatus`, `SYNC audit` — no match. Related to OF-12
  in spirit (missing detection) but specific to this path and fixable inside the repo today.

### F-3 — Raw database error strings are returned to the client on the partial-failure success path — **Low**

- **Location:** `backend/src/services/fhir/labSyncService.ts:608` → `:44-49` (`SyncResult.errors`) → `backend/src/controllers/fhirController.ts:192-193`
- **Observation:** Per-row failures are captured as `err.message.slice(0, 200)` — an unfiltered
  Prisma/PostgreSQL message — pushed into `errors`, returned as part of `SyncResult`, and serialized
  straight into the 200 response body by `triggerSync`. These strings can carry constraint names,
  column names and SQL fragments.
- **Why this is a finding rather than a style point:** the *same function* is deliberately careful
  about exactly this. Its catch block logs full detail server-side and throws a generic
  `ExternalServiceError`, with the comment *"Keep full detail server-side; never leak downstream
  OAuth/host detail to the client"* (`fhirController.ts:195-201`). The hard-failure path is
  sanitized; the partial-failure path is not. That is an inconsistency in one file, not a considered
  trade-off.
- **Impact under the current posture:** negligible — the only recipient is the founder, reading their
  own errors. The exposure is bounded to the requesting user's own sync at any scale, so this is
  internal-detail disclosure, not cross-user leakage.
- **Fix:** map row errors to a stable enumerated reason before they leave the service (e.g.
  `'encrypt_failed' | 'write_failed' | 'unknown'`), keep the raw message in the server log added by
  F-1, and return counts plus reasons rather than driver text.
- **Ledger check:** searched for `SyncResult`, `errors array`, `error leak` — no match. Prompt 32
  (error handling) owns the general class; this specific path is not in the ledger.

### F-4 — Untrusted FHIR Observation `value` / `id` are not type-validated before persistence — **Medium** (carried forward, never ledgered)

- **Location (pre-fix):** `backend/src/services/fhir/labSyncService.ts:634` (the guard), `:648` (the read), `:516` (the identity), `:532` (the encrypt). **Post-fix:** guard `:645-650`, read `:664`, range bounds `:669-672`.
- **Status:** **Fixed 2026-09-01** on this branch. Recorded in the ledger as OF-37.
- **Provenance:** raised as **F-1 of the 2026-06-16 review** of this prompt, at line numbers that the
  `c7c28e6` refactor has since invalidated. Re-verified line-by-line against HEAD today: **still
  true**. It appears nowhere in `OPEN_FINDINGS.md`, so per protocol Core rule 6 it is reported as a
  new finding rather than as a tracked one.
- **Observation:** `mapObservation` admits a value with a falsy/zero guard only —
  `if (!obs.valueQuantity?.value && obs.valueQuantity?.value !== 0) return null;` (pre-fix `:634`) — then read
  it straight through as `const value = obs.valueQuantity.value;` (pre-fix `:648`). `FHIRObservation` declares
  `value: number`, but the object comes from `response.json()` on an external HTTP response
  (`fhirClient.ts`), so the TypeScript type is not a runtime guarantee. There is no
  `Number.isFinite()` or `typeof` check anywhere on the path. A string `"abc"` and `Infinity` are both
  truthy and pass the guard (`NaN` is falsy and is correctly rejected). `obs.id` is likewise unguarded
  at `:516`.
- **Impact (two distinct defects):**
  1. A non-numeric value reaches `encryption.encrypt(String(row.value), salt)` (`:532`) and is stored
     as `Biomarker.valueEncrypted`. It decrypts to a non-numeric that trend math and in-range
     classification cannot interpret — `Number(...)` yields `NaN` and the reading silently misbehaves
     rather than failing. This compounds **OF-30** (`isInRange` mishandling absent ranges): both
     produce a plausible-looking but wrong range verdict on a health record.
  2. A missing `obs.id` makes `obsIdentity = "fhir:quest:undefined"` (`:516`), so **every** id-less
     observation collapses to one idempotency key: the first imports and all subsequent ones are
     silently dropped as "already imported". Across syncs they overwrite each other.
- **Why Medium and not higher:** per-observation failures are isolated (`:562-565`), so this corrupts
  or drops individual readings rather than aborting a sync — and the feature is unconfigured, so
  nothing is reachable today. It is above the other three findings here because it can put a *wrong
  value* into a health record, where they affect failure handling only.
- **Fix (applied 2026-09-01):** validate at the trust boundary in `mapObservation` — reject unless
  `typeof obs.valueQuantity.value === 'number' && Number.isFinite(...)`, and reject unless `obs.id` is
  a non-empty string. Both are `return null`, which the existing skip accounting already handles.
  Apply the same check to `refRange.low.value` / `refRange.high.value` (pre-fix `:651-654`, now `:669-672`), which were read
  with an `!== undefined` test and no type check.
- **Evidence (pre-fix, as found):**
  ```ts
  if (!obs.valueQuantity?.value && obs.valueQuantity?.value !== 0) return null;
  ```
- **What the fix does:** a finite-number check on the value, an id check, and the same finite
  check on both reference-range bounds — with five regression tests in
  `labSyncService.sync.test.ts` (string value, ±Infinity/NaN, zero still imports, missing/blank id,
  non-numeric bound):
  ```ts
  // Source: backend/src/services/fhir/labSyncService.ts:645-650
  const rawValue = obs.valueQuantity?.value;
  if (!isFiniteNumber(rawValue)) return null;
  if (typeof obs.id !== 'string' || obs.id.trim() === '') return null;
  ```
- **Ledger check:** searched `OPEN_FINDINGS.md` for `valueQuantity`, `type-validated`, `Observation`,
  `labSync`, `FHIR` and `Quest`, and read every FHIR-related entry. The ledger's only FHIR items are
  **OF-05** (PKCE store per-process), **OF-18** (no page/byte budget) and **OF-19** (SSRF host vs
  resolved IP). None covers input validation of observation payloads. Not in §Closed findings either.

## Already-tracked (no new severity)

- **OF-18** — FHIR sync has no page/byte budget — **confirmed.** `collectAllPages` still caps at 20
  pages (`backend/src/services/fhir/fhirClient.ts:107`), which bounds page count but not payload
  bytes. Matches the ledger. Worth noting that this cap is also what bounds F-1's amplification
  factor — the two findings are coupled, and raising the page cap raises F-1's worst case with it.
- **OF-19** — SSRF allowlist validates host, not resolved IP — **confirmed.** `assertAllowedFhirUrl`
  and `isPrivateOrLoopbackHost` (`backend/src/services/fhir/urlSafety.ts:64`, `:28-43`) still validate
  the hostname; the DNS-rebind residual is documented in the file header as L-40. Matches the ledger.
- **OF-05** — FHIR PKCE verifier store is per-process — **confirmed.** `stashChallenge` /
  `consumeChallenge` / `prune` remain an in-memory map with a 10-minute TTL
  (`backend/src/services/fhir/smartAuth.ts:387,399,409`). Single-process under the sandbox posture, so
  the ledger's conditional High ("if FHIR is enabled multi-instance") is not currently in effect.

## Checks passed

- [x] **Every chunk opens its own RLS context.** Both write paths call
  `withRLSTransaction(userId, …)` — the batched one at `:583-590` and the per-row retry at `:601-603`.
  Neither falls back to a bare `prisma.*` client, so neither can write outside
  `SET LOCAL app.current_user_id`.
- [x] **The per-row retry cannot double-write.** The chunk transaction is atomic, so a chunk that
  throws committed nothing, and the retry re-attempts the full chunk from a clean state. It is
  additionally safe because `upsertBiomarkerReading` is a **merge**, not an insert. This is load-bearing
  and undocumented at the call site: any future change that makes the write non-idempotent converts
  this fallback into a duplicate-row generator.
- [x] **`importedNames` and `importedOutOfRange` cannot double-count.** They are appended in the
  chunk-success branch (`:592-595`) and the per-row-success branch (`:605-606`), which are mutually
  exclusive — the `catch` at `:596` runs only if the `try` threw before `:591`.
- [x] **The BATCH audit count equals rows actually written.** `imported` advances only after a
  transaction has resolved — `imported += chunk.length` at `:591`, after the `await` at `:583`; and
  `imported++` at `:604`, after the `await` at `:601`. That same tally is what the fail-closed M17
  `logCreate('Biomarker','BATCH', { count: imported, … })` records (`:296-308`). No path increments
  without a commit, and none commits without incrementing.
- [x] **The import path cannot trigger the OF-26 RLS class.** `upsertBiomarkerReading` writes history
  only with `tx.biomarkerHistory.create(...)` (`backend/src/services/biomarkerSeries.ts:128,160`) and
  updates `tx.biomarker.update(...)` (`:135,177`). `biomarker_history` lacks an UPDATE policy, but
  nothing on this path issues an UPDATE against it; `biomarkers` has one. See
  [01-database-schema-review](./01-database-schema-review.md) for the full matrix.
- [x] **Audit rows exist for every token-affecting operation.** `CONNECT_INITIATED` (`:106-110`),
  `CONNECT` (`:183-187`), `SYNC` (`:336-344`), `SYNC_FAILED` (`:362-367`), `DISCONNECT` (`:409-410`),
  plus the fail-closed `logCreate('Biomarker','BATCH', …)` for the PHI write itself (`:296-308`).
- [x] **Audit metadata carries no observation values.** `auditMeta` is `operation`, `provider`,
  `imported`, `skipped`, `unmappedCount` (`:336-343`); the BATCH row adds `count`, `provider`,
  `sourceType`, `source` and the first 50 biomarker **names** (`:304`) — names, not values.
- [x] **Primary idempotency is keyed on the stable external id.** `obsIdentity =
  fhir:{provider}:{obs.id}` with an `existingSourceFiles` set short-circuiting non-amendments
  (`:516-521`); the value-based `dedupeKey` (`:705-710`) is the secondary check, seeded at `:497` and
  applied at `:526`. A re-sync is a true no-op and cannot clobber a later user edit.
- [x] **Unmapped LOINC codes are logged without PHI** — codes only, no values
  (`:347-350`).

## Unverifiable

- **Whether a chunk transaction actually times out at 50 upserts.** The 30s window at `:589` against
  `IMPORT_CHUNK_SIZE = 50` (`:442`) looks comfortable, but each `upsertBiomarkerReading` performs a
  find plus an insert-or-update plus a history insert, and the real cost depends on database latency.
  Establishing the safe chunk size needs a timed run against a populated database, which the sandbox
  cannot provide. Recorded rather than guessed.
- **Real-provider behavior.** `QUEST_FHIR_CLIENT_ID` is unset, so no end-to-end sync can be executed
  here; all findings are read from code.

## Not applicable under current posture

- Multi-instance concerns for the PKCE challenge store (OF-05) — single process, no deployment target.
  Re-check on reactivation.
