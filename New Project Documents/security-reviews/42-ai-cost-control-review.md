# AI Cost Control Review — 2026-09-01

> **Targeted re-run of the 2026-08-01 review**, at HEAD `478b98b`. No application code has changed
> since `5e067db` (2026-07-14).
>
> Re-run for two reasons. First, prompt 42 asserted that the blocked-request-quota class was closed
> ("blocked/failed/initiated attempts are now logged under a SEPARATE `RESOURCE_TYPE_ATTEMPT`") —
> true on the **chat** path only. **OF-24**, filed 2026-08-01 *after* the prompt refresh, records the
> identical defect still open on the **guidance** path; the prompt now carries that correction.
> Second, running the corrected prompt end-to-end meant enumerating all six usage counters, which
> surfaced a distinct counter-semantics defect that is not in the ledger.

**Posture:** Sandbox — no GCP (billing disabled ~2026-07-12; no deployment target, founder-only data) — per [OPEN_FINDINGS.md](../OPEN_FINDINGS.md) §Posture
**Code state:** `docs/prompt-library-and-doc-refresh-2026-08-01` @ `478b98b`
**Ledger read at:** `478b98b`

## Summary

| Severity | New | Already in ledger |
|---|---|---|
| Critical | 0 | 0 |
| High | 0 | 0 |
| Medium | 0 | 0 |
| Low | 1 | 3 |
| Dormant (launch checklist) | 0 | 0 |

One new finding. The dollar-denominated spend cap — the control that actually bounds cost — is
sound; both findings in this domain are in the **request-count** quota layer sitting above it, and
`aiSpendGuard` is the backstop that keeps them Low.

## New findings

### F-1 — The monthly upload quota is refundable by deleting the uploaded file — **Low**

- **Location:** `backend/src/services/usageTracker.ts:108-110` (the counter) · `backend/src/controllers/fileController.ts:360-371` (the refund)
- **Observation:** `pdfUploadsPerMonth` is backed by `pdfUploadsThisMonth`
  (`usageTracker.ts:144`), which counts **currently existing** rows:
  `tx.userFile.count({ where: { userId, createdAt: { gte: monthStart } } })`. It is a count of live
  rows, not of upload *events*. File deletion is a hard delete — `tx.userFile.delete({ where: { id } })`
  (`fileController.ts:368`), and `UserFile` carries no `deletedAt` / soft-delete column
  (`backend/prisma/schema.prisma`). Deleting an uploaded file therefore decrements the quota and frees
  the slot.
- **Why the value is retained.** The same transaction that deletes the file deliberately **unlinks
  rather than deletes** the extracted biomarkers — `tx.biomarker.updateMany({ where: { userFileId: id },
  data: { userFileId: null } })` (`fileController.ts:361-364`), commented *"Unlink biomarkers from this
  file (don't delete them)"*. That is correct product behavior on its own terms, but it means the
  cycle *upload → extract → delete → repeat* keeps every biomarker while restoring the quota. The
  expensive artifact of the paid Document AI / Claude extraction persists; only the thing being counted
  goes away.
- **Impact under the current posture:** none realized — one user, and the founder can raise their own
  limit. The reason this stays Low rather than Medium even at launch is that the real bound on this
  path is the **dollar** cap, not the count: `aiSpendGuard` fails closed with a 503 on budget breach,
  and it is mounted 14 times across the route files. `pdfUploadsPerMonth` is a plan-tier product
  limit, and this makes it advisory rather than enforced.
- **Fix:** count events, not rows. Either count `AuditLog` rows for the upload operation (the pattern
  `aiChatsToday` already uses — with OF-24's `operation`-filter caveat), or add a monotonic
  per-user/per-month counter that deletion does not touch. Do **not** solve it by refusing to delete
  files; data portability and deletion are HIPAA-relevant obligations and outrank a plan limit.
- **Evidence:**
  ```ts
  // Source: backend/src/services/usageTracker.ts:108-110
  tx.userFile.count({
    where: { userId, createdAt: { gte: monthStart } },
  }),
  ```
- **Ledger check:** searched `OPEN_FINDINGS.md` for `pdfUploadsPerMonth`, `userFile.count`, `quota`
  and `refund` — no match. Distinct from **OF-06** (TOCTOU: concurrent requests overshoot a limit)
  and from **OF-24** (failed requests consume a limit). This is a third shape: a *successful* request
  un-consuming its limit afterwards.

## Already-tracked (no new severity)

- **OF-24** — blocked and failed AI-guidance requests consume the user's daily quota — **confirmed
  verbatim at the cited lines.** The `aiGuidancePerDay` counter filters on `resourceType` +
  `action: 'READ'` + `createdAt` with **no `operation` filter** (`usageTracker.ts:115-122`), and all
  three guidance writes go through `logAccess`, which hardcodes `action: 'READ'`
  (`backend/src/services/auditLog.ts:383`): `GUIDANCE_BLOCKED_NO_BAA`
  (`backend/src/routes/biomarkerRoutes.ts:154-155`), `GUIDANCE_NOT_FOUND` (`:187-188`) and the only
  real use, `PHI_ACCESS` (`:284-285`). The chat-path fix it should mirror is intact —
  `RESOURCE_TYPE_ATTEMPT = 'HealthGuideAttempt'`
  (`backend/src/controllers/aiChatController.ts:48`), used at `:147-150`, `:213` and `:349`.
  **New observation for the ledger:** OF-24 is the *complete* remaining instance of this class, not a
  sample. Of the six counters in `getUserUsage`, exactly two count audit rows —
  `aiChatsToday` (protected by L-35) and `aiGuidanceToday` (OF-24). The other four —
  `pdfUploadsThisMonth`, `totalBiomarkers`, `activeInsurancePlans`, `costAnalysesThisMonth`
  (`usageTracker.ts:108-125`) — count domain rows that only exist on success, so a blocked or failed
  request cannot consume them. Fixing OF-24 closes the class.
- **OF-06** — plan-limit / AI-quota TOCTOU race — **confirmed.** `checkPlanLimit` remains read-only;
  the KNOWN RACE comment and the rejected half-locking design are documented at
  `usageTracker.ts:182-198`, immediately above the `getUserUsage` call at `:199`. Matches the ledger.
- **OF-27** — plan gate issues six count queries per gated request — **confirmed.** `checkPlanLimit`
  needs one counter but calls `getUserUsage` (`usageTracker.ts:199`), which issues all six in a
  `Promise.all` (`:98-125`), including unbounded `tx.biomarker.count` and `tx.auditLog.count`.
  Matches the ledger.

## Checks passed

- [x] **Unlimited tiers short-circuit before the count query.** `checkPlanLimit` returns early for
  `isUnlimited(limitValue)` without touching the database (`usageTracker.ts:175-177`), so a PRO/TEAM
  account is bounded only by the dollar cap — which is why the next check matters.
- [x] **`aiSpendGuard` is mounted on the paid paths.** 14 references across `backend/src/routes/`,
  matching the index's "8 mount points across 5 route files" once router-level and import lines are
  excluded. It fails **closed** with a 503 on budget breach, so an unlimited tier is still bounded in
  dollars.
- [x] **The counter's resource-type strings agree with the writers.** `RESOURCE_HEALTH_GUIDE =
  'HealthGuide'` and `RESOURCE_BIOMARKER_GUIDANCE = 'biomarker_ai_guidance'`
  (`usageTracker.ts:40-41`) match the strings the controllers emit. A drift here would silently
  zero the counter and disable the limit.
- [x] **Both AI counters go through `logAccess`, not `logCreate`/`logUpdate`.** `logAccess` hardcodes
  `action: 'READ'` (`auditLog.ts:383`), which is what the counters filter on; a future switch to
  another logger would zero the count.
- [x] **`getUserUsage` runs inside `withRLSContext`.** All six counts execute in one
  `withRLSContext(userId, …)` transaction (`usageTracker.ts:91`), so they are mutually consistent and
  RLS-scoped. A bare `prisma.*` call here would miss `SET LOCAL app.current_user_id` and, under the
  NOBYPASSRLS role, return zero — under-counting to zero and disabling the limit entirely.
- [x] **Window math is server-side and UTC.** `startOfTodayUTC` / `startOfMonthUTC`
  (`usageTracker.ts:43-53`) derive from `new Date()`; no request field influences the window, so a
  user cannot reset a quota by manipulating their clock or request body.
- [x] **The limit boundary is the documented one.** `allowed: current < limitValue`
  (`usageTracker.ts:204`) — the Nth use is allowed, the N+1th blocked.
- [x] **`costAnalysisPerMonth` is not vulnerable to the OF-24 class.** It counts `tx.costAnalysis`
  rows (`usageTracker.ts:123-125`), which are written only on success.

## Unverifiable

- **Whether `pdfUploadsPerMonth` is intended as a cost control or a storage cap.** F-1's severity
  assumes cost control, which is how this prompt's domain frames it. If the intent is storage, the
  current row-count semantics are arguably correct and F-1 reduces to a naming issue. This is a
  product decision, not a code fact — flagged rather than assumed.

## Not applicable under current posture

- Redis-backed shared spend store (`RedisSpendStore`, selected when `REDIS_URL` is set) — single
  process, no deployment target, so `InMemorySpendStore` is the only live path. The per-process
  limitation is tracked as **OF-07**. Re-check on reactivation.
