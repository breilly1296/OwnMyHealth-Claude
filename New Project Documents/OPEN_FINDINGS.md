# OPEN_FINDINGS.md — Single Authoritative Open-Findings Ledger

> **Reader contract**: this is the ONE list of open security / compliance / cost / trust findings for OwnMyHealth.
> Every other document (`SECURITY_STATUS.md`, `KNOWN_ISSUES.md`, security reviews, GTM readiness) **links here and must not restate severities**. If another doc disagrees with this ledger, this ledger wins and the other doc is stale.
>
> Created 2026-07-11 to close scrutiny finding **P0-6** (severity ledgers contradicted each other: `SECURITY_STATUS.md` claimed 0 open High while `KNOWN_ISSUES.md` listed H-1/H-2/H-3; the 2026-06-21 assessment's Critical appeared in neither).
>
> Severities are posture-dependent (impact × exposure under the **current posture** — see §Posture). Re-triaged 2026-07-14 for the sandbox posture; the full old→new disposition is in §Re-triage disposition.

| Field | Value |
|---|---|
| **Last updated** | 2026-12-14 (OF-50–OF-57 from the sign-in and dashboard review, fixed the same day on branch `feat/login-dashboard-improvements`); before that 2026-12-13 (OF-47–OF-49 from the re-entry analysis); before that 2026-09-01 (OF-32–OF-37 from the targeted prompt re-run; OF-38–OF-46 from the first browser QA pass, four fixed the same day) |
| **Posture** | **Sandbox — no GCP** (see §Posture) |
| **Code state** | `docs/prompt-library-and-doc-refresh-2026-08-01` @ `478b98b`. Last commit touching application code is `5e067db` (2026-07-14); everything since is docs/CI |
| **Sources reconciled** | This ledger @ `2656a82`; founder posture decision (2026-07-14 session); repo re-verification 2026-07-14 (OF-01 blob presence via `git cat-file -e`, commits `8ec3989`/`0456c50`, migrations through `20260712`, PR #227 state). **2026-08-01**: full RLS policy inventory across all 34 migrations, `prompts/_drift-audit-2026-08-01.md`, and `security-reviews/44-token-revocation-review.md` **2026-09-01**: full policy × command matrix (all four commands, DROP-aware) across all 34 migrations, and the first review of `importObservations`; see `security-reviews/01-database-schema-review.md`, `41-fhir-lab-integration-review.md`, `42-ai-cost-control-review.md`. **2026-09-01 (b)**: `qa-reports/QA_REPORT_2026-09-01.md` (Claude-in-Chrome pass, 20 defects), each High+ claim re-verified against code and the backend log. |
| **Open counts** | **Live: 0 Critical · 2 High · 4 Medium · 26 Low** (32 items; 7 Lows Accepted-with-trigger) **· Dormant (launch checklist): 7** · OF-20 merged into OF-08 · OF-11 & OF-23 closed 2026-07-14 · OF-24–OF-31 added 2026-08-01 · OF-32–OF-37 added 2026-09-01 · **OF-38–OF-46 added 2026-09-01 (QA pass)** · **OF-29, OF-30, OF-37, OF-38, OF-39, OF-40, OF-41 fixed on this branch 2026-09-01; OF-42, OF-44 fixed 2026-09-02** (listed here until merge moves them to §Closed) |

---

## Posture: sandbox, no GCP (declared 2026-07-14)

**Facts.** The founder decided 2026-07-14 that OwnMyHealth will not use Google Cloud for the time being (cost); the project is a pre-launch sandbox for a hopeful future launch. GCP billing on project `#1046989989964` has been disabled since ~2026-07-12 (verified: deploys fail at image push), which suspends the deployed stack (Cloud Run backend, Cloud SQL prod DB, GCS buckets); Google eventually deletes resources on billing-disabled projects. There is no deployment target and no real users.

**Explicit assumption.** All data ever stored in the prod stack was founder/test data. **If any real third-party PHI was ever stored, this re-triage is invalid** and the affected findings (OF-01, OF-03, OF-12) revert to their pre-2026-07-14 severities.

**What this changes.** Exposure is now "local sandbox, single process, founder-only data." Findings that only exist when deployed move to **Dormant (launch checklist)** below — they are not current risks, but each carries the severity it re-acquires at launch so nothing is forgotten.

**Global reactivation triggers (hard).** Any one of the following reopens every dormant item at its reactivation severity and forces a full re-triage of this ledger:
- re-enabling GCP billing on any project this repo's history can authenticate to — **OF-01's key deletion is a precondition for this**;
- deploying the app anywhere (any cloud, any tier);
- any real user, or any non-founder PHI entering any database;
- marketing/making the product available to others.

**Pipeline under this posture (2026-12-13).** `deploy.yml` no longer runs on push to `master`/`main`; it runs only when started by hand (`workflow_dispatch`). Restoring the push trigger is part of re-enabling a deploy target, so it falls under the triggers above.

---

## Severity rubric (the ONE rubric)

Severity = worst realistic impact × exposure **under the current posture**, on a single scale regardless of class (security, cost, availability, compliance, product trust). A cost-DoS or compliance gap can be High; "not a classic vuln" is not a reason to downgrade.

| Severity | Meaning |
|---|---|
| **Critical** | PHI exposure or credential-compromise path exercisable **now** |
| **High** | Material harm likely on the current path (e.g. a hazard that silently re-arms on a foreseeable event, a core flow broken under normal ops) |
| **Medium** | Harmful under specific conditions; accepted races with backstops; missing detection |
| **Low** | Hardening, documented-accepted residuals, tech debt |

Status values: **Open** · **In progress** (fix drafted/uncommitted) · **Accepted** (with a written re-evaluation trigger) · **External-ops** (action lives outside the repo — GCP console, vendor paperwork) · **Dormant (launch checklist)** (not a current risk under this posture; carries a reactivation severity + trigger).

---

## High

### OF-01 — Production GCP service-account private key recoverable from git history
- **Class**: security / compliance · **Status**: Open (External-ops + repo work) · **Alias**: OMH-C01 (assessment 2026-06-21) · **Critical → High 2026-07-14**
- **Fact**: commit `202f2dd` (2026-01-07) committed `backend/gcp-ocr-key.json.json` containing the real private key for `ocr-service@ownmyhealth-prod.iam.gserviceaccount.com` (key id `109ec48bab8a95f27168f8d6e406ce28ac4794bc`). It was removed from HEAD ~37s later (`528d5f9`) but the blob is still reachable — **re-verified 2026-07-14** via `git cat-file -e 202f2dd:backend/gcp-ocr-key.json.json` (exists; contents not printed). Anyone with repo read access (clone, fork, CI cache, backup) can recover it.
- **Why High (was Critical)**: rubric-Critical requires a path exercisable *now*. Billing on the project has been disabled since ~2026-07-12, which suspends the billed APIs this SA could reach (Document AI, GCS) — the key still authenticates to IAM but currently has nothing live behind it. The remaining hazard is **silent re-arm**: re-enabling billing instantly revives the key with whatever access it retained, and nothing would force anyone to remember it at that moment. IAM deletion status is **unverified — treat the key as alive**.
- **Hard gate**: deleting this key is a **precondition for ever re-enabling GCP billing** (posture §Global reactivation triggers).
- **Done when**:
  1. Key `109ec48b…` deleted — or the `ocr-service` SA deleted, or the GCP project shut down — in GCP IAM. Free, works with billing disabled, ~5 minutes — **external, GCP console**;
  2. A dated determination recorded here that the key is dead (this downgrades the historical blob to inert);
  3. Best-effort: check Cloud Logging for use of the key since 2026-01-07 while console access lasts; if logs are unavailable or data-access logs were never enabled, record that instead. (Sandbox assumption — founder/test data only — lowers the stakes of this step.)
  4. History purged (`git filter-repo` / BFG + force-push) **before the repo ever gains collaborators, forks, or goes public** — hygiene once 1–2 are done. Until purged, the OF-11 nightly history scan stays red **by design** (it is this finding's regression guard). Alternative after step 2 only: a narrowly-scoped, dated `.gitleaks.toml` allowlist entry for the dead key.
- **Owner**: founder (GCP console + repo).

### OF-38 — Auth limiter counted session-maintenance traffic and the client retried 429s: ordinary use locked the user out of login
- **Class**: availability / core flow · **Status**: **Fixed 2026-09-01** (on this branch — move to §Closed on merge) · **Found**: 2026-09-01 (QA browser pass, D-1; also the trigger for D-2, D-3, D-13, D-16) · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-1
- **Fact (confirmed in code)**: three compounding causes. (1) `backend/src/routes/authRoutes.ts` applied `authLimiter` (20 per 15 minutes, keyed by IP) to **every** `/auth/*` route via `router.use(authLimiter)` — including `/refresh`, which the SPA calls on every full page load, and `/me`, called right after it. Ten reloads inside one window exhausted the budget for login too. (2) `src/services/api/client.ts` retried any 429 up to `MAX_RETRY_429 = 3` times with a blind 1s/2s/4s back-off, exempting only `/auth/refresh|logout|logout-all` — so one Sign-in click became four counted login attempts, one Export click three, and the registration form sat on a full-screen loading state for ~13 s. (3) CORS listed no `exposedHeaders`, so the client's `Retry-After` logic could never read the header the limiter sends and always fell back to the blind retry.
- **Why High**: rubric — "a core flow broken under normal ops". This is not a tester artefact: the second lockout in the QA run was triggered by one legitimate login after the idle timeout. Also the trigger for OF-42.
- **Done 2026-09-01**: `/refresh`, `/me`, `/logout`, `/logout-all` are exempt from `authLimiter` (they are not brute-forceable — each needs a valid cookie or bearer token — and remain behind the global `standardLimiter`); the client retries a 429 **only** on a server-supplied `Retry-After` ≤ 5 s and **never** on `/auth/*`; CORS exposes `Retry-After` and `RateLimit-*`. Tests: `backend/src/routes/authRoutes.limiter.test.ts` (9 — which routes are and are not behind the limiter), `src/__tests__/services/apiClient.retry.test.ts` (5 — the retry policy).
- **Re-eval trigger**: any deploy — re-run QA §A after enabling `REDIS_URL` (OF-07), since the limiter store changes.


---


---

### OF-47 — AI extraction redacted its own JSON: any 5-digit number became [ZIP_REDACTED] and the parse failed
- **Class**: correctness / core flow · **Status**: **Fixed 2026-12-13** (on this branch — move to §Closed on merge) · **Found**: 2026-12-13 (re-entry analysis, N1)
- **Fact (reproduced)**: `claudeExtraction.ts` and `sbcExtraction.ts` ran `stripPHIFromText` over Claude's raw JSON *before* `JSON.parse`. Its ZIP pattern turns `"oopMaxFamily": 12000` into `"oopMaxFamily": [ZIP_REDACTED]`, which does not parse. SBC uploads for most family plans (family out-of-pocket max ≥ $10,000) silently fell back to the regex `parseSBC`; a lab report with any 5-digit value (e.g. WBC 10500) failed extraction outright. No fixture contained a 5-digit number.
- **Why High**: rubric — a core flow broken under normal ops, silently.
- **Done 2026-12-13**: both services parse first, then scrub only the parsed strings (`stripPHIFromStrings`, `utils/phiRedaction.ts`). Tests: `claudeExtraction.test.ts` (5-digit value), `sbcExtraction.test.ts` (12000 / 24000 family maxima), `phiRedaction.test.ts` (numbers untouched, nested strings scrubbed) — the extraction tests fail against the old code.

### OF-48 — AI-extracted lab results were dated the day of upload
- **Class**: correctness / data integrity · **Status**: **Fixed 2026-12-13** (on this branch — move to §Closed on merge) · **Found**: 2026-12-13 (re-entry analysis, N2)
- **Fact (traced)**: `redactPHI` replaces every MM/DD/YYYY date before the text reaches Claude, so the model never sees the collection date; the Claude path's `labDate` came only from the model, and the summary text it returns has no dates, so `labUploadController` fell back to `new Date()`. Every US-format report extracted by Claude was plotted on its upload day, corrupting trends.
- **Why High**: core flow produces wrong data under normal ops.
- **Done 2026-12-13**: the collection date is read locally from the unredacted text before redaction (`utils/labReportDate.ts` — labelled collected/received/reported dates only, never an unlabelled date, which is usually the DOB; built from parts, no timezone parsing). The model's date is kept only as a real YYYY-MM-DD when the report has no labelled date, and the prompt now tells it to omit rather than guess. The date is no longer logged (PHI); logs carry `labDateSource` / `hasLabDate`. Tests: `labReportDate.test.ts` (16), `claudeExtraction.test.ts` (3).
- **Not changed**: `extractDateFromText` (Document AI path) still falls back to the first unlabelled date in the text, which can be a DOB — candidate follow-up: try `extractCollectionDate` first.

## Medium

*(OF-23 closed 2026-07-14, see Closed findings. OF-37 back-filled 2026-09-01 — raised 2026-06-16, never swept in. OF-39–OF-41 from the QA pass, fixed the same day.)*


### OF-37 — Untrusted FHIR Observation `value` / `id` are not type-validated before persistence
- **Class**: data integrity / input validation · **Status**: **Fixed 2026-09-01** (on this branch — move to §Closed on merge) · **Found**: 2026-06-16 (F-1 of the first prompt-41 review) · **Entered this ledger**: 2026-09-01 · **Full detail**: [`security-reviews/41-fhir-lab-integration-review.md`](./security-reviews/41-fhir-lab-integration-review.md)
- **Fact (re-verified at HEAD 2026-09-01)**: `mapObservation` admits a value with a falsy/zero guard only — `if (!obs.valueQuantity?.value && obs.valueQuantity?.value !== 0) return null;` (pre-fix `backend/src/services/fhir/labSyncService.ts:634`; the guard is now a finite-number check at `:646`) — then read it through unchecked (pre-fix `:648`, now `:664`). `FHIRObservation` declares `value: number`, but the object is parsed from an external HTTP response, so the TypeScript type is not a runtime guarantee. A string `"abc"` and `Infinity` are both truthy and pass (`NaN` is falsy and is correctly rejected). `obs.id` was unguarded (now rejected when missing or blank at `:650`). `refRange.low/high.value` were read with an `!== undefined` test and no type check (pre-fix `:651-654`; now finite-checked at `:669-672`).
- **Impact (two defects)**: (1) a non-numeric value reaches `encryption.encrypt(String(row.value), salt)` (`:532`) and is stored as `Biomarker.valueEncrypted`, decrypting to something trend math and in-range classification read as `NaN` — a wrong verdict on a health record rather than a visible failure; this compounds **OF-30**. (2) a missing `obs.id` makes `obsIdentity = "fhir:quest:undefined"` (`:516`), collapsing every id-less observation onto one idempotency key — the first imports, the rest are silently dropped as already-imported.
- **Why Medium**: per-observation failures are isolated (`:562-565`), so it corrupts or drops individual readings rather than aborting a sync; and Quest FHIR is unconfigured, so nothing is reachable today. It ranks above OF-33/34/35 because it can put a *wrong value* into a health record, where those affect failure handling only.
- **Done 2026-09-01**: `isFiniteNumber` type guard on the value, the id, and both reference-range bounds (`backend/src/services/fhir/labSyncService.ts:631-650`, `:669-672`); five regression tests in `labSyncService.sync.test.ts`; backend FHIR suite 40/40.
- **Done when** (original criteria, met): `mapObservation` rejects unless `typeof obs.valueQuantity.value === 'number' && Number.isFinite(...)` and `obs.id` is a non-empty string, with the same check applied to the reference-range bounds. All are `return null`, which the existing skip accounting already handles.
- **Re-eval trigger**: **High** on enabling Quest FHIR against a real provider — at that point wrong values enter a patient record from a source the user trusts.
- **Why it took until 2026-09-01 to be ledgered**: it was raised on 2026-06-16, three weeks before this ledger was created (2026-07-11) to close scrutiny finding P0-6. The 2026-07-11 reconciliation swept `SECURITY_STATUS.md` and `KNOWN_ISSUES.md`; the per-prompt security reviews were not swept. See §Revision 2026-09-01.

### OF-39 — Every form date default and date-only relative label was derived from UTC, not the viewer's calendar day
- **Class**: data integrity · **Status**: **Fixed 2026-09-01** (on this branch — move to §Closed on merge) · **Found**: 2026-09-01 (QA browser pass, D-10) · **Same class as**: OF-29 · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-10
- **Fact (confirmed in code)**: 32 occurrences of `new Date().toISOString().split('T')[0]` in `src/` (13 in demo sample data, **19 live**): the date fields of Add Measurement, New Goal, Add Insurance Plan and the SBC upload all defaulted to the **UTC** calendar day, as did the "today" fallbacks in biomarker import, lab-report parsing and file processing. For every viewer behind UTC that is *tomorrow* from their local 8pm (5pm PST) — so a measurement added in the evening was **stored dated the next day** unless the user noticed and changed the field. Separately, `RecentActivity` parsed date-only values as UTC midnight, so a reading entered today read "yesterday".
- **Why Medium**: wrong stored dates on a health record are a data-integrity defect, not a display glitch — but a single user, and every affected field is editable. Expect **High** at launch.
- **Done 2026-09-01**: `todayDateOnly`, `dateOnlyPlusDays` and `parseDateOnlyLocal` in `src/utils/format.ts` (local calendar day, documented); all 19 live sites replaced; `RecentActivity` labels date-only readings by local calendar day ("today" / "yesterday"). Tests: `src/__tests__/utils/format.test.ts` (+9), `RecentActivity.test.tsx` (+2); `AddMeasurementModal.test.tsx` had **enshrined the UTC value** and was corrected. Whole frontend suite green under both `America/Los_Angeles` and `Pacific/Auckland`.
- **Residual**: `src/data/sampleData.ts` still uses the UTC idiom for demo fixtures (cosmetic).
- **Re-eval trigger**: any new date field — the lint-free way to regress this is to reach for `toISOString()` again; consider an ESLint `no-restricted-syntax` rule for `toISOString().split('T')`.

### OF-40 — A goal created without a start value used its TARGET as the baseline, so the first progress log reported 100% and auto-completed it
- **Class**: correctness / clinical trust · **Status**: **Fixed 2026-09-01** (on this branch — move to §Closed on merge) · **Found**: 2026-09-01 (QA browser pass, D-5) · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-5
- **Fact (confirmed in code)**: the manual goal form links a biomarker but sends no `startValue`; `createHealthGoal` then stored the **target** as the baseline ("harmless fallback"). On the first progress log `calculateProgress` saw `start == target`, hit its `totalChange <= 0 → return 100` branch, and `updateGoalProgress` flipped the status to ACHIEVED — for a DECREASE goal whose reading (176) was *above* the target (170). A user was told a cholesterol goal was achieved when the number moved the wrong way.
- **Why Medium**: a wrong clinical statement on the user's own record; one user; the goal can be re-opened by hand.
- **Done 2026-09-01**: (1) `calculateProgress` no longer treats a degenerate span as achieved — it judges the current reading against the target directly (`backend/src/controllers/healthGoalsController.ts`); (2) `createHealthGoal` seeds the baseline from the linked biomarker's current reading inside the RLS transaction when no start value is supplied; (3) the New Goal form sends `startValue` from the selected biomarker. Tests: `healthGoalsController.test.ts` (+3: degenerate baseline above/below target, linked-biomarker seeding).
- **Data note**: goals created before this fix keep their target-as-baseline row. They now compute correctly on the next progress log, but one already flipped to ACHIEVED (e.g. the QA goal `QA-D1`) stays ACHIEVED until its status is changed by hand.

### OF-41 — Dashboard "Add manually" opened the measurement modal with an empty biomarker list
- **Class**: core flow / onboarding · **Status**: **Fixed 2026-09-01** (on this branch — move to §Closed on merge) · **Found**: 2026-09-01 (QA browser pass, D-4) · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-4
- **Fact (confirmed in code)**: the dashboard passes its **nav** category (`'Overview'`) to `AddMeasurementModal`, which builds its dropdown from `measurementOptions[category]` — undefined for a nav label, so the list held only the placeholder. A brand-new user had no way to enter data from the dashboard; the category pages worked because they pass a real catalog category.
- **Why Medium**: the first action a new user is invited to take was a dead end; a workaround existed via the sidebar.
- **Done 2026-09-01**: when the incoming category is not a catalog category the modal asks for one first, then scopes the biomarker list to it. Tests: `src/__tests__/components/AddMeasurementModal.category.test.tsx` (2); the legacy "empty dropdown" expectation in `AddMeasurementModal.test.tsx` was rewritten — it had enshrined the bug.


---


---

## Low

### OF-03 — Legacy plaintext filenames confined to the suspended prod DB (sunset path)
- **Class**: compliance / ops · **Status**: Open (External-ops) · **Aliases**: L-3 (KNOWN_ISSUES), L24 ops follow-up (SECURITY_STATUS §3), scrutiny P0-1 · **High → Low 2026-07-14**
- **Fact**: new uploads encrypt `user_files.original_filename`; legacy plaintext rows exist only in the prod Cloud SQL instance, which is suspended under disabled billing and subject to Google's eventual deletion. No DROP migration in tree (latest: `20260712_add_sessions_update_policy`); **PR #227** (self-guarded drop of the plaintext column) is OPEN/DRAFT — re-verified 2026-07-14.
- **Why Low (was High)**: the High rationale was plaintext PHI residue *in production while marketed as encrypted-at-rest*. There is no production and no marketing; residual exposure requires GCP account compromise or a billing re-enable before deletion.
- **Done when** (either path):
  - (a) **Sunset (expected)**: prod Cloud SQL instance deletion confirmed in the console — deliberate deletion preferred over waiting for Google (clean "no PHI left behind" exit; export anything wanted first) → close this finding; then merge PR #227 (with no legacy rows anywhere, its backfill precondition is vacuous and any future DB is created post-DROP).
  - (b) **Revival**: if the instance is ever brought back, the original path applies — `backfill-userfile-filenames` DRY RUN → `--apply` → DROP migration, evidence in `RUNBOOK.md`.

### OF-06 — Plan-limit / AI-quota TOCTOU race (count-then-allow)
- **Class**: correctness · **Status**: Accepted · **Aliases**: H-1 (KNOWN_ISSUES), M-L34/L36 (SECURITY_STATUS), scrutiny P1-7 · **Medium → Low 2026-07-14**
- **Fact**: `checkPlanLimit` is read-only; N concurrent requests can overshoot a finite limit by N−1 (`backend/src/services/usageTracker.ts` KNOWN RACE comment). Highest-cost path backstopped by the fail-closed dollar `aiSpendGuard`.
- **Amended 2026-08-01 — concurrency is not required.** `requirePlanLimit('maxBiomarkers')` gates per-**request**, not per-**row**, so a single `POST /api/v1/biomarkers/batch` from a user one row under the cap overshoots by up to `batchSize−1` with **no concurrency at all** (`backend/src/routes/biomarkerRoutes.ts:95-105`, where the residual is commented). The OCR/upload path mitigates by truncating the batch in-transaction (`controllers/upload/shared.ts`, M12); the direct batch endpoint has no equivalent. Consequence for the prescribed fix: the atomic reservation must reserve **N slots**, not one.
- **Why Low now**: no deployed instance and no third-party users — an overshoot requires the founder racing their own requests, bounded by the dollar cap.
- **Re-eval trigger (unchanged, sharpened)**: **becomes High and a launch blocker the day plan limits guard paid entitlements** — atomic reservation (`UPDATE … WHERE n < :limit RETURNING n` inside `withRLSTransaction`) is a billing-launch prerequisite (scrutiny P0-5). Also: observed abuse.

### OF-09 — Access-token staleness check fails OPEN on DB error
- **Class**: security (fail-open) · **Status**: Accepted · **Alias**: M-3 (KNOWN_ISSUES) · **Medium → Low 2026-07-14**
- **Fact**: `isAccessTokenStale` returns `false` if the revocation-cutoff read throws (`backend/src/services/authService.ts`); a just-revoked token could be accepted during a DB outage. Bounded by 15-min access-token lifetime + 15s cache TTL.
- **Why Low now**: requires a DB outage + a freshly revoked token + an attacker holding it — negligible in a founder-only sandbox.
- **Re-eval trigger**: any real incident involving revocation; a move to longer session lifetimes; **re-rate at launch** (was Medium).

### OF-10 — CSP allows `'unsafe-inline'` styles
- **Class**: hardening · **Status**: Open · **Aliases**: M-4 (KNOWN_ISSUES), scrutiny P2-6 · **Medium → Low 2026-07-14**
- **Fact**: `styleSrc: ["'self'", "'unsafe-inline'"]` with `TODO(csp-nonce)` (`backend/src/app.ts`); Tailwind + third-party runtime style injection block a nonce CSP today.
- **Why Low now**: style-injection XSS hardening with a single founder user has ~nil exposure. Still valid sandbox-era code work (no cloud dependency).
- **Done when**: nonce-based CSP migration; `'unsafe-inline'` removed. **Re-rate Medium at launch.**

### OF-14 — In-memory access-token blacklist is per-process
- **Status**: Accepted · **Alias**: M-2 (KNOWN_ISSUES) · unchanged Low. Largely closed by DB-backed `tokens_valid_after` + `revoked_access_tokens`; only the redundant in-memory map is per-process — moot single-process anyway.

### OF-16 — PBKDF2 iteration try-both fallback (no per-ciphertext KDF metadata)
- **Status**: Open (debt) · **Aliases**: L-2 (KNOWN_ISSUES), scrutiny P2-7 · unchanged Low. `TODO(key-rotation)` in `backend/src/services/encryption.ts`. Environment-independent; fine sandbox-era work. **Done when**: KDF params stored per row/user; full re-encrypt; fallback removed.

### OF-17 — `pdf-parse@1.1.1` unmaintained on the PHI ingestion path
- **Status**: Accepted (documented decision) · **Aliases**: L-4 (KNOWN_ISSUES), OMH-L01 (2026-06-21) · unchanged Low. Exact-pinned, pure-JS, wrapped in `secureParsePdf()` guards. **Re-eval trigger**: a CVE against `pdf-parse`, or a verified `pdfjs-dist` text-only migration on the future deploy platform.

### OF-18 — FHIR sync has no page/byte budget
- **Status**: Accepted · **Alias**: L-13 (SECURITY_STATUS) · unchanged Low. Feature off by default (`QUEST_FHIR_CLIENT_ID` empty). **Done when**: page/byte budget in `labSyncService.syncLabResults`.

### OF-19 — SSRF allowlist validates host, not resolved IP (DNS-rebind residual)
- **Status**: Accepted · **Alias**: L-40 (SECURITY_STATUS) · unchanged Low. Trusted hosts are operator-configured, not user input.

### OF-21 — Transitive npm advisories: 1 high (hono) + 8 moderate (uuid chain)
- **Status**: Accepted / deferred majors · **Aliases**: M-5 (KNOWN_ISSUES), OMH-I01/I02 · unchanged Low. `hono` advisories are Lambda/Windows-static specific; `uuid` fix gated on a breaking `@google-cloud/storage` major (which OF-23's storage abstraction may make swappable). Nothing is deployed, so reachability is nil.

### OF-24 — Blocked and failed AI-guidance requests consume the user's daily quota
- **Class**: correctness / product trust · **Status**: Open · **Found**: 2026-08-01 (prompt-43 review re-run)
- **Fact**: the `aiGuidancePerDay` counter counts audit rows matching `resourceType='biomarker_ai_guidance'` **and** `action='READ'`, with **no filter on the `operation` metadata field** (`backend/src/services/usageTracker.ts:115-122`). All three guidance audit writes use `auditService.logAccess(...)` under that resourceType, and `logAccess` unconditionally writes `action: 'READ'` (`backend/src/services/auditLog.ts:383`). So the BAA-gate refusal (`GUIDANCE_BLOCKED_NO_BAA`, 503, `biomarkerRoutes.ts:154`) and the not-found path (`GUIDANCE_NOT_FOUND`, 404, `:187`) each burn a quota slot for a request that never reached Claude — only `:284` (`PHI_ACCESS`) is a real use.
- **Why this is a bug and not a design choice**: the identical defect was found and deliberately fixed on the AI-**chat** path. `aiChatController.ts:40-48` documents it as **L-35** and routes blocked/failed attempts to a separate `RESOURCE_TYPE_ATTEMPT = 'HealthGuideAttempt'` that the counter does not match, explicitly so they do not consume quota. The guidance path never received the same treatment.
- **Impact**: a FREE user (`aiGuidancePerDay: 5`) exhausts their whole daily allowance with five requests against non-existent biomarker UUIDs, or on any day `ANTHROPIC_BAA_ACTIVE` is unset — the BAA gate 503s *and* burns quota, so restoring the key leaves the user still locked out for the rest of the UTC day. Self-inflicted only: the audit row carries the caller's own `userId` and RLS scopes the count, so there is no cross-tenant path.
- **Why Low now**: founder-only sandbox; the only person whose quota can be burned is the person who can also raise the limit.
- **Done when**: the two non-success writes move to a distinct resourceType (e.g. `biomarker_ai_guidance_attempt`) that `usageTracker` does not match, preserving the audit trail without consuming quota — a controller-side change only, exactly as in L-35; plus a case in `biomarkerRoutes.guidance.test.ts`.
- **Re-eval trigger**: **Medium the moment any non-founder user exists.** The fix is small and has a working precedent in the same codebase, so there is no good reason to carry this to launch.

### OF-25 — `revoked_access_tokens` has no RLS UPDATE policy but is written by `upsert`
- **Class**: correctness / RLS · **Status**: Open (**structural fact confirmed; runtime failure UNVERIFIED**) · **Found**: 2026-08-01 (prompt-44 review re-run) · **Same class as**: OF-22 (closed)
- **Fact (confirmed)**: the table is `ENABLE` + `FORCE ROW LEVEL SECURITY` and defines exactly three policies — `_select_own`, `_insert_own`, `_delete_own` (`backend/prisma/migrations/20260613_revoked_access_tokens/migration.sql:29-39`). There is **no UPDATE policy**. On an RLS-enabled table a command with no matching policy is denied outright; `is_admin_session()` cannot help, because the admin branch lives inside policies that do not exist for UPDATE. The single-device revocation write is a Prisma `upsert` keyed by `jti`, running under a **user** context (`withRLSContext(verifiedUserId, ...)`, `backend/src/services/authService.ts:380-386`). The `create` branch satisfies `_insert_own`; the **conflict branch is an UPDATE** with nothing to satisfy.
- **Not established**: whether Prisma's `upsert` with an **empty** `update: {}` actually emits an UPDATE at runtime (it may emit `INSERT ... ON CONFLICT DO UPDATE`, a SELECT-then-UPDATE pair, or optimize the no-op away). Both non-optimized forms require an UPDATE policy. This was not executed — do not treat the failure as confirmed.
- **Impact if realized**: bounded. The conflict branch is reached only on a **replayed revocation of the same `jti`** (double-clicked logout, client retry, logout on an already-revoked token). The first insert succeeded, so the revocation holds and **no token stays valid** — this is not a security bypass. What breaks is (a) the documented idempotency of the write, (b) silently, because the throw is swallowed by the best-effort catch (`authService.ts:391-396`) and surfaces only as a `warn`, and (c) as a trap for any future code that legitimately needs to update a revocation row, which would pass in dev (BYPASSRLS) and fail in production (NOBYPASSRLS) — precisely the OF-22 failure shape.
- **Note**: the migration's own comment says the policies mirror `sessions` (`migration.sql:20-25`). That is no longer true — `sessions` gained `sessions_update_own` on 2026-07-12 and this table did not.
- **Done when**: (1) confirm-or-refute by revoking the same `jti` twice under the NOBYPASSRLS `omh_app` role — cheap, the `rls` CI job already provisions that role; (2) if confirmed, either add `revoked_access_tokens_update_own` mirroring `sessions_update_own`, or make the write insert-only and tolerate the duplicate-key error (`update: {}` shows no update is actually wanted); (3) pin it with a case in `rls.test.ts` beside the existing `sessions row lock` block (`rls.test.ts:541`).
- **Re-eval trigger**: any deploy; or any change that makes a revocation row legitimately mutable.

### OF-26 — Two maintenance jobs UPDATE tables that have no RLS UPDATE policy (potential silent data loss)
- **Class**: correctness / data-loss risk · **Status**: Open (**structural fact confirmed; runtime behavior UNVERIFIED**) · **Found**: 2026-08-01 · **Same class as**: OF-22 (closed), OF-25
- **Fact (confirmed)**: a full policy inventory across all 34 migrations found four live tables with SELECT/INSERT/DELETE policies and no UPDATE policy. `audit_logs` is **intentional** (audit rows are immutable by design). The other three are UPDATEd by code:

  | Table | Written by | RLS context |
  |---|---|---|
  | `biomarker_history` | `tx.biomarkerHistory.updateMany` — history re-parenting (`backend/src/services/biomarkerConsolidation.ts:145`) | **user** (`withRLSTransaction(userId, ...)`, `maintenance/consolidateBiomarkerSeries.ts:103`) |
  | `goal_progress_history` | `tx.goalProgressHistory.update` — PHI re-encryption (`backend/src/services/goalValueBackfill.ts:127`) | **user** (`withRLSTransaction(userId, ...)`, `maintenance/backfillGoalValues.ts:113`) |
  | `revoked_access_tokens` | `upsert` conflict branch | **user** — tracked separately as OF-25 |

  Unlike OF-25 there is no Prisma ambiguity here: `.update()` and `.updateMany()` are unambiguously UPDATE statements. Both run under a *user* context, so `is_admin_session()` does not apply — and with no UPDATE policy at all, nothing does.
- **Impact if realized**: `backfill-goal-values` would fail to re-encrypt `GoalProgressHistory.valueEncrypted`; `consolidate-biomarkers` would fail to re-parent history rows. The second is the dangerous one: `applyUserConsolidation` documents that the re-parent must succeed **before** the duplicate delete, or the duplicate's FK cascade drops the history (`biomarkerConsolidation.ts:130-136`). A silently-failing re-parent followed by a successful delete is **irreversible PHI loss**, not a no-op. Whether the transaction aborts (safe) or the failure is caught and the delete proceeds (unsafe) is the specific question to answer.
- **Why Low now**: no deployment target; these are `workflow_dispatch`-only jobs, DRY-RUN by default, and local development connects as a BYPASSRLS role — so the failure cannot be triggered by ordinary sandbox work.
- **Done when**: (1) determine per table whether UPDATE should be **allowed** (add the policy) or **forbidden** (change the code — for `biomarker_history`, delete-and-reinsert rather than re-parent). Do not add policies reflexively: `audit_logs` proves the absence is sometimes the point. (2) Establish the abort-vs-continue behavior of `applyUserConsolidation` on a failed re-parent. (3) Add live-PG coverage under the NOBYPASSRLS role.
- **Re-eval trigger**: **High** on any `apply=true` maintenance run against a NOBYPASSRLS role, or any deploy. This is a launch blocker, not a current risk.

### OF-27 — Plan gate issues six count queries per gated request
- **Class**: performance / tech debt · **Status**: Open · **Found**: 2026-08-01
- **Fact**: `checkPlanLimit` needs exactly one usage counter but calls `getUserUsage`, which issues all six counts in a `Promise.all` — including unbounded `tx.biomarker.count` and `tx.auditLog.count` (`backend/src/services/usageTracker.ts:199`, `:87-137`). A single lab upload passes two gates (`pdfUploadsPerMonth` + `maxBiomarkers`, `uploadRoutes.ts:84,88`) and therefore fires **12** count queries before the handler runs.
- **Why Low now**: single user, no load. No security consequence.
- **Done when**: `checkPlanLimit` resolves `NUMERIC_LIMIT_TO_USAGE[action]` and issues only that count. Keep `getUserUsage` as-is for `planRoutes.ts`, which genuinely needs all six for the usage-bar display — the one-transaction design there is deliberate (mutually-consistent numbers, `usageTracker.ts:84-85`).
- **Re-eval trigger**: any load testing, or a deploy.

### OF-28 — Accessibility defects (4 items, one owner, one fix session)
- **Class**: accessibility · **Status**: Open · **Found**: 2026-08-01 (first run of prompt 47) · **Full detail**: [`security-reviews/47-accessibility-review.md`](./security-reviews/47-accessibility-review.md)
- **Context**: the 2026-06-20/21 a11y waves largely succeeded — all 15 dialog surfaces use `useFocusTrap` with `role="dialog"` + `aria-modal` + a resolving `aria-labelledby` **and** `tabIndex={-1}`; a skip link works; `lang` is set; zoom is not blocked; there are no positive `tabIndex` values; every `focus:outline-none` has a `focus-visible` replacement. Data export and account deletion — the two compliance-critical flows — are fully keyboard-operable. These four items are what the waves did not reach.
- **Items**:
  1. **The HIPAA idle-timeout dialog bypasses the shared focus trap** (`src/contexts/AuthContext.tsx:411-450`). It has the right ARIA and `autoFocus` moves focus in, but there is no Tab trap, no Escape, no focus restoration, no scroll-lock — so `aria-modal="true"` promises an inertness nothing enforces, on the one modal whose purpose is to be acted on before an automatic logoff. Missed because the wave searched `src/components/**` and this lives in `src/contexts/`.
  2. **Trend charts have no non-visual equivalent** (`BiomarkerChart.tsx`, `TrendSparkline.tsx`) — Recharts emits SVG with no accessible name. `BiomarkerRangeBar.tsx:65-70` is the in-repo pattern to copy (`role="img"` + a label carrying status in words).
  3. **Dropdowns declare `role="menu"` / `aria-haspopup="listbox"` without arrow-key or Escape support** (`ExportMenu.tsx:112-130`, `TrendsPage.tsx:189,248`) — promising an interaction model that is not implemented is worse than promising nothing.
  4. **No `eslint-plugin-jsx-a11y`** (zero hits in `eslint.config.js` / `package.json`), so the waves' gains have no regression guard. Item 1 is the proof: one dialog outside the search path stayed unmigrated for six weeks with nothing flagging it.
- **Why Low now**: founder-only sandbox. Accessibility harm requires users who are not the author.
- **Done when**: item 1 migrated to `useFocusTrap` and added to `dialogA11y.test.tsx`; items 2-3 addressed or explicitly accepted; `eslint-plugin-jsx-a11y` recommended ruleset added to the existing `frontend` CI lint step.
- **Re-eval trigger**: **Medium on any non-founder user.** ADA Title III / Section 508 expectations attach to consumer health services — a legal question this ledger does not answer, but the reason this is not purely cosmetic.
- **Caveat on the evidence**: all verification was **static** (attributes present, handlers wired, names resolving). No screen reader was used, and nothing in CI uses one. Treat the passes as "correct by construction", not "verified in use".

### OF-29 — Goal deadlines off by one day in negative-UTC locales, and the whole date class is unguarded
- **Class**: correctness · **Status**: **Fixed 2026-09-01** (on this branch — move to §Closed on merge) · **Found**: 2026-08-01 (first run of prompt 49) · **Full detail**: [`security-reviews/49-calculation-correctness-review.md`](./security-reviews/49-calculation-correctness-review.md)
- **Fact (a) — the bug**: `daysRemaining` (`src/components/analytics/GoalTrackerPanel.tsx:97-101`) mixes a UTC-parsed date-only value (`new Date(targetDate)`, where `HealthGoal.targetDate` is `@db.Date`) with a local `new Date()`. In America/Los_Angeles a goal due `2026-08-02` reads **"Due today"** on the afternoon of Aug 1 and **"Overdue by 1 day"** on the afternoon of Aug 2. Silent, plausible, consistent — nothing looks broken.
- **Fact (b) — why it survived, and will recur**: `Grep` for `TZ=` / `timezone` / `America/` across `vitest.config.ts`, `src/__tests__/setup.ts` and `package.json` returns **zero hits**, and there is no test file for `src/utils/format.ts`. CI runs in **UTC** — the one timezone where this entire class is invisible. Three commits of fixes (`b376949`, `ea57001`, `45a0cbc`) are protected by nothing.
- **Why Low now**: display-only (no stored value is wrong) and one user.
- **Done 2026-09-01**: (1) `daysUntilDateOnly` (`src/utils/format.ts:76-82`) reduces both sides to a calendar day, with the viewer-LOCAL "today" choice commented, and now backs `GoalTrackerPanel.daysRemaining`; (2) `vitest.config.ts` forces `TZ=America/Los_Angeles` for the whole frontend suite and `ci.yml` runs a second `Pacific/Auckland` leg; (3) `src/__tests__/utils/format.test.ts` covers `formatDateOnly` / `formatDate` / `daysUntilDateOnly` and carries a canary that fails if the forced zone stops taking effect. Suite green in both zones (324 tests).
- **Done when** (original criteria, met): (1) `daysRemaining` compares calendar days on both sides, with a deliberate, commented choice between viewer-UTC and viewer-local "today"; (2) the frontend suite runs under a forced negative-UTC timezone (`test: { env: { TZ: 'America/Los_Angeles' } }`), ideally a two-timezone matrix; (3) a `format.test.ts` asserts `formatDateOnly('2026-01-01')` renders Jan 1 and that `formatDate` on a timestamp still renders local.
- **Re-eval trigger**: **Medium on any non-founder user.** Fix (1) and (2) together — (1) alone fixes one instance of a class that has now recurred four times.

### OF-30 — `isInRange` reports "out of range" for a biomarker with no reference range
- **Class**: correctness / clinical trust · **Status**: **Fixed 2026-09-01** (on this branch — move to §Closed on merge; reachability was never traced — fixed by construction instead) · **Found**: 2026-08-01
- **Fact**: `isInRange` is `value >= normalRange.min && value <= normalRange.max` (`src/utils/biomarkers/trendCalculations.ts:179-181`). `Biomarker.normalRange` is non-optional, but **`ExtractedBiomarker.normalRange` is optional** (`src/types/index.ts:125`) — a lab report stating no reference range legitimately produces one. With an absent range both comparisons against `undefined` are false, so the function returns `false`, rendering as **out of range**.
- **Not established**: whether the upload → review → save path can deliver such a biomarker to `isInRange` without a range being populated first. The type permits it; the runtime path was not traced.
- **Impact if reachable**: "we don't know this marker's reference range" and "this marker is abnormal" are different clinical statements. Showing the second for the first is alarming rather than reassuring — the safer failure direction, but still wrong, and it erodes trust in every other out-of-range badge.
- **Done 2026-09-01**: `isInRange` returns `boolean | null` (`src/utils/biomarkers/trendCalculations.ts`) and its one caller, `RecentActivity`, renders `null` as a neutral "Range unknown" badge. Tests: `src/__tests__/utils/isInRange.test.ts`, `src/__tests__/components/RecentActivity.test.tsx`. **Residual, not ledgered**: five components still inline `value >= normalRange.min && value <= normalRange.max` against the non-optional `Biomarker.normalRange` type (`BiomarkerChart`, `BiomarkerGraph`, `BiomarkerRangeBar`, `TrendModal`, `TrendDetailModal`). They are type-guarded today; if `normalRange` ever becomes optional on `Biomarker`, each needs the same tri-state.
- **Done when** (original criteria, met): absence is represented explicitly (`boolean | null`, or a `hasRange` flag) and rendered as "range unknown" rather than a status. Cheaper than tracing the reachability question.
- **Re-eval trigger**: any real lab upload lacking a stated reference range.

### OF-31 — SBC extraction confidence is computed then discarded; plan financials shown without uncertainty
- **Class**: product trust · **Status**: Open · **Found**: 2026-08-01 (first run of prompt 48) · **Full detail**: [`security-reviews/48-insurance-domain-review.md`](./security-reviews/48-insurance-domain-review.md)
- **Fact**: `sbcExtraction.ts:734` defines a confidence-scoring contract for the model, and the lab path persists an equivalent (`UserFile.extractionConfidence`). `InsurancePlan` has no such column and no confidence value reaches the SBC upload UI. A deductible extracted at low confidence from a poor scan is stored and rendered identically to a high-confidence one — and then feeds `extractProjectedOOP` to produce a dollar figure the user makes decisions on.
- **Context — what is *not* wrong**: the extraction trust boundary itself is sound. `sanitizeExtractedSbc` (`controllers/upload/shared.ts:509-562`) type-checks, non-negative-checks and ceiling-clamps every numeric, strips control characters and caps every string, caps every array, whitelists `planType`, and validates dates — so a hallucinated or hostile value cannot reach the database out of range. This finding is about *uncertainty disclosure*, not input validation.
- **Why Low**: the user can see and edit every extracted field in the confirm step before it is used.
- **Done when**: confidence is persisted alongside the plan and surfaced per-field in the existing SBC review step.
- **Re-eval trigger**: any non-founder user; any marketing claim about extraction accuracy.
- **Related, not separately ledgered**: `comparePlans` silently drops unowned/stale plan ids then 404s with "At least 2 valid plans required", which reads as a broken feature (`insuranceController.ts:802-812`) — note the per-id silence is deliberate and correct, since naming the id would confirm another user's plan exists. And `planIdNumber` is unvalidated plaintext `VarChar(100)` sitting next to the encrypted `memberId`; a user transcribing from their card can put a member ID in it, outside `PHI_FIELDS` and every guarantee `PHI_TAXONOMY.md` makes. Cheap to encrypt now, expensive after there are rows.


### OF-32 — `user_encryption_keys` has no RLS DELETE policy (latent; blocks the OF-16 key-rotation work)
- **Class**: correctness / latent data-loss · **Status**: Open (**structural fact confirmed; not currently exercised**) · **Found**: 2026-09-01 (widened run of prompt 01) · **Same class as**: OF-22 (closed), OF-25, OF-26 · **Full detail**: [`security-reviews/01-database-schema-review.md`](./security-reviews/01-database-schema-review.md)
- **Fact (confirmed)**: the table is FORCE RLS and defines exactly `_select_own`, `_insert_own`, `_update_own` (`backend/prisma/migrations/20260107_add_rls_policies/migration.sql:134,138,142`). There is **no DELETE policy**, and on an RLS-enabled table a command with no matching policy is denied outright.
- **Why it is not a current defect**: nothing deletes from it. `userEncryptionKey` across `backend/src` yields only `findFirst` and `create` (`backend/src/services/userEncryption.ts:55,76,99,129`). The sole removal path is the FK cascade from `users` (`schema.prisma:124`, `onDelete: Cascade`), and PostgreSQL performs referential actions with system privileges, bypassing RLS.
- **Why it is still worth an id**: the table's own columns — `version`, `isActive`, `rotatedAt` (`schema.prisma:120-123`) — exist for key rotation and retirement, which is precisely what **OF-16** schedules. The first implementation that retires a superseded key with an explicit delete under a user context will be denied by the engine, and — per OF-22's precedent — invisibly in dev, which connects as BYPASSRLS.
- **Why Low**: no code path exercises it, no deployment target.
- **Done when**: a decision is recorded *before* OF-16's rotation work lands — either add `user_encryption_keys_delete_own`, or record the absence as deliberate the way `audit_logs` is (key rows may be intended as append-only, retired via `isActive`/`rotatedAt`). Do not add the policy reflexively.
- **Re-eval trigger**: **High** on any implementation of key rotation/retirement (OF-16), or any explicit delete added against this table.
- **Note on why the 2026-08-01 inventory missed it**: that pass was scoped to UPDATE gaps ("four live tables with SELECT/INSERT/DELETE policies and no UPDATE policy"). A missing **DELETE** policy was outside what it looked for. The 2026-09-01 matrix covers all four commands.

### OF-33 — FHIR import's per-row fallback amplifies a systemic failure into N transactions and discards the cause
- **Class**: availability / observability · **Status**: Open · **Found**: 2026-09-01 (first review of `importObservations`) · **Full detail**: [`security-reviews/41-fhir-lab-integration-review.md`](./security-reviews/41-fhir-lab-integration-review.md)
- **Fact**: when a chunked write transaction fails, the handler assumes the cause is one bad row and retries every reading in the chunk in its own transaction (`backend/src/services/fhir/labSyncService.ts:596-611`). That assumption is never tested. For a systemic cause — the 30s transaction timeout (`:589`), pool exhaustion, a lost connection, an RLS denial of the OF-25/OF-26 class — all 50 retries also fail, turning one failed transaction into 51. The chunk error is additionally swallowed by a bare `} catch {` at `:596`, so the first and most informative failure is never logged.
- **Why Low**: Quest FHIR is unconfigured (`QUEST_FHIR_CLIENT_ID` empty; `questSMARTConfig` throws at `labSyncService.ts:57-59`), and there is no deployment target. Same gating basis as OF-18/OF-19.
- **Done when**: the chunk error is bound and logged once, and the fallback stops after K consecutive per-row failures — at which point the one-bad-row hypothesis is disproven.
- **Re-eval trigger**: **Medium** on enabling Quest FHIR against a real provider, or any deploy. Coupled to OF-18: raising the 20-page `collectAllPages` cap raises this finding's worst case with it.

### OF-34 — A fully-failed FHIR import is recorded as a clean sync
- **Class**: observability / data integrity · **Status**: Open · **Found**: 2026-09-01 · **Full detail**: [`security-reviews/41-fhir-lab-integration-review.md`](./security-reviews/41-fhir-lab-integration-review.md)
- **Fact**: on the success path the connection row is written with `syncStatus: 'idle'`, **`syncError: null`** and a fresh `lastSyncAt` (`backend/src/services/fhir/labSyncService.ts:326-331`) whenever the outer sync did not throw — including when every reading was skipped by the fallback. The `SYNC` audit row carries only `imported`, `skipped` and `unmappedCount` (`:336-343`); the `errors` array is not included, and the fail-closed BATCH `logCreate` is gated on `imported > 0` (`:296`), so a totally failed import writes no CREATE row either. A sync where all N readings failed is server-side indistinguishable from one that legitimately had nothing to import, and `syncError: null` asserts the opposite of what happened.
- **Why Low**: feature unconfigured; no deployment target; no alerting exists to mislead yet.
- **Done when**: `syncError` carries a capped summary when `errors.length > 0`, and `errorCount` is added to the `SYNC` audit metadata. Counts only — no PHI in audit metadata.
- **Re-eval trigger**: **Medium** on enabling Quest FHIR, or any deploy. Sits directly beneath **OF-12** (no breach-detection alerting or error-tracking SDK) — OF-12 is the control that would otherwise catch this.

### OF-35 — Raw database error strings are returned to the client on the FHIR partial-failure path
- **Class**: information disclosure · **Status**: Open · **Found**: 2026-09-01 · **Full detail**: [`security-reviews/41-fhir-lab-integration-review.md`](./security-reviews/41-fhir-lab-integration-review.md)
- **Fact**: per-row failures are captured as unfiltered `err.message.slice(0, 200)` (`backend/src/services/fhir/labSyncService.ts:608`), returned as `SyncResult.errors` (`:44-49`) and serialized into the 200 response by `triggerSync` (`backend/src/controllers/fhirController.ts:192-193`). These can carry constraint names, column names and SQL fragments.
- **Why this is a defect and not a trade-off**: the same function's catch block is deliberately careful about exactly this, logging full detail server-side and throwing a generic `ExternalServiceError` with the comment *"Keep full detail server-side; never leak downstream OAuth/host detail to the client"* (`fhirController.ts:195-201`). The hard-failure path is sanitized; the partial-failure path is not.
- **Why Low**: exposure is bounded to the requesting user's own sync at any scale — internal-detail disclosure, not cross-user leakage — and the feature is unconfigured.
- **Done when**: row errors are mapped to enumerated reasons before leaving the service, with the raw message kept in the server log added by OF-33.
- **Re-eval trigger**: any deploy, or any non-founder user.

### OF-36 — The monthly upload quota is refundable by deleting the uploaded file
- **Class**: cost control / plan enforcement · **Status**: Open · **Found**: 2026-09-01 (run of prompt 42) · **Full detail**: [`security-reviews/42-ai-cost-control-review.md`](./security-reviews/42-ai-cost-control-review.md)
- **Fact**: `pdfUploadsPerMonth` is backed by `pdfUploadsThisMonth` (`backend/src/services/usageTracker.ts:144`), which counts **currently existing** rows — `tx.userFile.count({ where: { userId, createdAt: { gte: monthStart } } })` (`:108-110`) — not upload events. Deletion is a hard delete (`backend/src/controllers/fileController.ts:368`; `UserFile` has no soft-delete column), so removing a file frees the slot. The same transaction deliberately **unlinks rather than deletes** the extracted biomarkers (`fileController.ts:361-364`), so *upload → extract → delete → repeat* keeps every biomarker while restoring the quota: the expensive artifact of the paid Document AI / Claude extraction persists, and only the counted thing goes away.
- **Why Low**: one user who can raise their own limit; and the real bound on this path is the **dollar** cap, not the count — `aiSpendGuard` fails closed with a 503 on budget breach. `pdfUploadsPerMonth` is advisory rather than enforced, which is a plan-tier product problem, not a spend problem.
- **Distinct from OF-06 and OF-24**: OF-06 is concurrent requests overshooting a limit; OF-24 is failed requests consuming a limit. This is a third shape — a *successful* request un-consuming its limit afterwards.
- **Done when**: the quota counts events rather than live rows (audit rows for the upload operation, subject to OF-24's `operation`-filter caveat, or a monotonic per-user/per-month counter). **Not** by refusing deletion — data deletion is a HIPAA-relevant obligation and outranks a plan limit.
- **Re-eval trigger**: **Medium** on any paying non-founder user.
- **Open question (product, not code)**: whether this limit is intended as cost control or as a storage cap. If storage, the row-count semantics are arguably correct and this reduces to a naming issue.

### OF-42 — A failed sign-out is silent, and the refresh cookie survives it
- **Class**: session security · **Status**: Fixed 2026-09-02 (on this branch — move to §Closed on merge): a failed `POST /auth/logout` surfaces a toast with the request id (Tier 1 item 1), and both logout handlers clear the cookies in `finally` so a failed revocation still leaves the browser without the credential (`authController.ts`, pinned by `authRoutes.logout.test.ts`) · **trigger removed** by OF-38 · **Found**: 2026-09-01 (QA browser pass, D-3) · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-3
- **Fact**: `AuthContext.logout` awaits `POST /auth/logout` and then clears client state **whether or not the call succeeded**, with no message. The refresh token is an httpOnly cookie the client cannot clear, so when the logout call fails (in the QA run: a 429 from the auth limiter) the server session stays valid and the next page load silently signs the user back in — observed seven minutes after "Sign out". Any logout failure (network, 5xx) produces the same result.
- **Why Low now**: OF-38 removed the only failure the QA run could produce, and there is one user on one machine. **Medium at launch** — "Sign out" on a shared machine is the control a user relies on.
- **Done when**: a failed logout is surfaced to the user, and the server clears the refresh cookie in every logout response path it can (including error paths), so a failed revocation still leaves the browser without the credential.

### OF-43 — Knowledge Base search only matches plan and insurer names, and renders nothing when there are no results
- **Class**: product · **Status**: Open · **Found**: 2026-09-01 (QA browser pass, D-7 — filed there as "search does nothing", reclassified) · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-7
- **Fact (confirmed in code)**: `useInsuranceKnowledgeBase.handleSearch` is client-side and filters `kb.searchPlans(filters)` by `planName` / `insurerName` only (`src/components/insurance/useInsuranceKnowledgeBase.ts`); a benefit query such as "primary care visit copay" matches nothing, and `InsuranceKnowledgeBase.tsx` renders the results block only when `searchResults.length > 0` — so the page does not change at all. No request is expected (there is no server search), which is why the QA run saw none. A manually-entered plan also reports "0 benefits indexed", so benefit search would have nothing to match even if it existed.
- **Why Low**: one user; the Browse / Compare / Insights tabs work.
- **Done when**: search covers indexed benefits, and an empty result renders a "no results" state.

### OF-44 — Goals summary tiles are fetched once and never refreshed after a mutation
- **Class**: product · **Status**: Fixed 2026-09-02 (on this branch — move to §Closed on merge): the Goals page now reads through TanStack Query (`src/hooks/queries/healthGoals.ts`); every mutation invalidates the `['goals']` subtree, so the summary is refetched after each change (pinned by `healthGoalsQueries.test.tsx`) · **Found**: 2026-09-01 (QA browser pass, D-12) · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-12
- **Fact (confirmed in code)**: `GoalTrackerPanel` loads `summary` once alongside the goals list and the tiles prefer `summary?.active` over the live list; nothing refetches the summary after create / progress / status changes, so the tiles contradict the list beneath them until reload.
- **Done when**: the summary is refetched after each mutation, or the tiles are derived from the loaded list.

### OF-45 — Expanded biomarker trend card: "Data Points" excludes the current reading, and the card ignores the dark theme
- **Class**: product / display · **Status**: Open · **Found**: 2026-09-01 (QA browser pass, D-11 + D-18) · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-11, §D-18
- **Fact (confirmed in code)**: `BiomarkerGraph.tsx` renders `history.length`, and the current reading is not part of `history`, so two plotted points read "Data Points: 1". The same component carries six hard-coded light-theme classes and no `dark:` variants — the one panel the user opens to read is the brightest thing on a dark page, with a low-contrast heading.
- **Done when**: the count includes the current reading; the card uses the shared dark-theme tokens.

### OF-46 — The regex fallback lab-report parser produces wrong rows at high self-scored confidence when Claude is unavailable
- **Class**: data integrity (ingestion) · **Status**: Open · **Found**: 2026-09-01 (QA browser pass, D-8) · **Full detail**: [`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) §D-8
- **Fact**: the Claude extraction never ran during the QA pass — every Anthropic call failed upstream with `400 "Your credit balance is too low"` (backend log) — so the text PDF fell through `ocrService.ts` to the regex parser `extractBiomarkersFromText`. From a three-row fixture it produced five rows: two invented values (10 and 4 mg/dL, both flagged out of range), HDL relabelled as Total Cholesterol, and one reference range applied to every analyte — all pre-selected for import at 82–90% *self-scored* confidence. The confidence number carries no information about which path produced the rows.
- **Why Low now**: sandbox; the fallback is reached only when the paid path fails. **Medium at launch** — a credits outage is exactly the moment this parser is what users get, and everything it emits is checked by default on the review screen.
- **Done when**: (1) the review screen says which extractor produced the rows and does not pre-select fallback rows; (2) the fallback's self-scored confidence is capped or shown as such; (3) the Claude path is verified with a real lab PDF once credits are restored — its quality is still **unknown**.
- **Caveat**: the fixture was a minimal machine-generated PDF; the mislabelling and the shared reference range are unlikely to be fixture artefacts, the invented rows might be.


---


---

### OF-49 — Haiku 4.5 spend costed at Haiku 3.5's price
- **Class**: cost · **Status**: **Fixed 2026-12-13** (on this branch — move to §Closed on merge) · **Found**: 2026-12-13 (re-entry analysis, N3)
- **Fact**: `aiCostTracker.ts` priced `claude-haiku-4-5-20251001` at $0.80 / $4 per million tokens; list price is $1 / $5. Haiku traffic (chat, guidance, lab extraction) was under-counted by 20% against the spend caps.
- **Why Low**: the per-user `$5/day` cap still binds well before the under-count matters in the sandbox.
- **Done 2026-12-13**: pricing corrected; the calculation is exported as `estimateCostUsd` and pinned by `aiCostTracker.pricing.test.ts`. `FINANCIAL_TRACKER.md` §3a's worked example and the figures derived from it are recomputed ($0.005 → $0.006 per Haiku call).

### OF-50 — A wrong password ran the session-recovery path (refresh, then sign-out)
- **Class**: correctness / auth · **Status**: **Fixed 2026-12-14** (branch — move to §Closed on merge) · **Found**: 2026-12-14 (sign-in review; measured in a browser: three requests per failed sign-in)
- **Fact**: the API client treated a 401 from `/auth/login` like an expired session: `POST /auth/refresh`, then the auth-failure callback (`POST /auth/logout`, query-cache clear), and only then the error. Where a refresh cookie was still valid the refresh succeeded and the wrong password was sent a second time — two of the five attempts the limiter allows.
- **Done 2026-12-14**: credential endpoints (`/auth/login`, `/register`, `/demo`, `/forgot-password`, `/reset-password`, `/resend-verification`, `/verify-email`) return their 401 as it is (`client.ts`, `isCredentialEndpoint`). Pinned by `apiClient.session.test.ts`.

### OF-51 — Deactivated and demo accounts were distinguishable before the password check
- **Class**: security (account enumeration) · **Status**: **Fixed 2026-12-14** (branch) · **Found**: 2026-12-14 (backend sign-in review)
- **Fact**: `attemptLogin` returned "Account is deactivated" for ANY password, and "Demo mode is disabled in production" for the demo address with no hash work — the same oracle L21 and L-1 closed for locks and verification. Separately, the timing-equaliser hash for unknown emails was a fixed cost-12 hash while the default work factor is 13, so an unknown email answered in roughly half the time of a known one.
- **Done 2026-12-14**: the active check runs after the password is verified (a wrong password gets the uniform 401 and no attempt is recorded); the demo-disabled branch answers exactly like an unknown email; the equaliser hash is built at start-up at `config.security.bcryptRounds`. Pinned in `authService.test.ts`.

### OF-52 — The reset and verification email endpoints were never rate limited by their own limiter
- **Class**: security (abuse) · **Status**: **Fixed 2026-12-14** (branch) · **Found**: 2026-12-14 (backend sign-in review; reproduced against the installed `express-rate-limit`)
- **Fact**: `/forgot-password` and `/resend-verification` sat behind `strictAuthLimiter`, which counts only failed requests — and both handlers always answer 200. Nothing was ever counted: an address could be mail-bombed (each email invalidating the previous link) up to the 20-per-window auth limiter. The shared bucket also meant five mistyped passwords locked the same person out of "Forgot password?".
- **Done 2026-12-14**: new `emailActionLimiter` (5 per 15 min per email+IP, every request counted, own bucket) on both routes. Wiring pinned by `authRoutes.limiter.test.ts`.

### OF-53 — Health Guide chat answered 401 after a normal sign-in until the page was reloaded
- **Class**: correctness · **Status**: **Fixed 2026-12-14** (branch) · **Found**: 2026-12-14 (backend sign-in review; traced on both sides)
- **Fact**: `/ai/chat` is bearer-only (it is CSRF-exempt), the SPA sends a bearer only when it holds an access token in memory, and `POST /auth/login` did not return one — only `/auth/refresh` did.
- **Done 2026-12-14**: login and demo login return `token` alongside `user`, the same shape as refresh. Confirmed in a browser (`data:{token,user}`).

### OF-54 — Session restore took two round trips, and a doomed one for every signed-out visitor
- **Class**: performance · **Status**: **Fixed 2026-12-14** (branch) · **Found**: 2026-12-14 (measured in a browser)
- **Fact**: a reload ran `POST /auth/refresh` then `GET /auth/me` in series before anything rendered; a first-time visitor's refresh was rejected by CSRF (403) on every visit; the refresh call had no timeout, so a hung API left the splash screen up indefinitely.
- **Done 2026-12-14**: the refresh response carries `user` (already loaded inside the rotation transaction); the SPA uses it and falls back to `/auth/me` only when it is absent; no session cookie hint → no request; the refresh is bounded at 15 s; an unreachable server is reported as such instead of looking signed out. Confirmed in a browser: 0 API requests on a first visit, 1 auth request on reload.

### OF-55 — Sign-in form: validation unreachable, focus lost, claims the product cannot support
- **Class**: accessibility / UX / trust · **Status**: **Fixed 2026-12-14** (branch) · **Found**: 2026-12-14 (measured in a browser)
- **Fact**: native validation pre-empted the page's own inline messages; inputs were disabled during submit, dropping focus to the document after a failed attempt; "Forgot password?" preceded the password field in tab order; the only `h1` was a marketing line hidden below 1024px; on a 320×568 screen the form started below the fold; the primary button was 2.8–4.1:1; an unverified user had no way to resend the verification email; the page claimed "HIPAA-compliant" and "never shared", which the Privacy Policy contradicts.
- **Done 2026-12-14**: `LoginPage.tsx` rewritten around `noValidate` + inline errors linked with `aria-invalid`/`aria-describedby`, read-only (not disabled) inputs, focus management, DOM order, one `h1`, form first on small screens, AA colours, a resend action on `EMAIL_NOT_VERIFIED`, and corrected copy (also `index.html` meta). Pinned by `LoginPage.test.tsx`.

### OF-56 — Dashboard: a failed load looked like an empty account; landing page had no current nav item
- **Class**: correctness / accessibility · **Status**: **Fixed 2026-12-14** (branch) · **Found**: 2026-12-14 (dashboard review)
- **Fact**: when `GET /biomarkers` failed the overview rendered the first-run "no biomarkers yet" state; the whole shell was replaced by a full-screen spinner during the first load; at `/` no nav item was current (`Overview` vs `Dashboard`); collapsed nav groups left 25 invisible links in the tab order with no `aria-expanded`; the onboarding wizard overrode every other page for a new account; 23 of 24 category tiles were empty for a typical account; the overview said how many biomarkers needed attention but not which.
- **Done 2026-12-14**: error panel with retry; skeleton inside the shell; nav alias + disclosure semantics + `invisible` collapsed panels; wizard scoped to the landing page; categories with data first, empties behind a toggle; a "Needs attention" list built from the stats hook's out-of-range list (one range rule for the page). Pinned by `Dashboard.test.tsx` and `DashboardContent.test.tsx`.

### OF-57 — Every page, sign-in included, preloaded the chart and PDF libraries
- **Class**: performance · **Status**: **Fixed 2026-12-14** (branch) · **Found**: 2026-12-14 (dashboard review; confirmed in `dist/index.html`)
- **Fact**: with one flat `manualChunks` rule the bundler placed React inside the `charts` chunk and the dynamic-import helper inside `pdf`, so the entry imported both: ~1.4 MB (≈420 KB gzip) of chart and PDF code before first render on every page. The dashboard chunk also imported the chart library statically through the category view.
- **Done 2026-12-14**: prioritised `codeSplitting` groups with React in its own chunk (`vite.config.ts`); the category view is lazy. `dist/index.html` now preloads neither heavy chunk. The Google Fonts stylesheet (blocked by the page's own CSP, so Inter never loaded) is replaced by a self-hosted variable font.

## Dormant — launch checklist (not current risks; reactivation severity in parentheses)

These items were open operational risks under the deployed-on-GCP posture. Under the sandbox posture they have no exposure surface. **They reopen automatically at the listed severity on any global reactivation trigger** (§Posture). Platform-specific wording is generalized — the next deploy may not be GCP.

### OF-04 (High) — No MFA
- **Aliases**: scrutiny P0-4, GTM readiness. No TOTP/second-factor library in backend deps. A medical record is a high-value account; MFA is the standard consumer mitigation for the simplest takeover path. **Pure code, no cloud dependency — recommended sandbox-era build.** Done when: optional TOTP + recovery codes; enforced on sensitive operations; recovery flow tested.

### OF-05 (High, if FHIR is enabled multi-instance) — FHIR PKCE verifier store is per-process
- **Aliases**: H-2 (KNOWN_ISSUES), L-39 (SECURITY_STATUS), scrutiny P1-2. PKCE `code_verifier` Map is per-process (`backend/src/services/fhir/smartAuth.ts` — "SHARED STORE REQUIRED"); a callback routed to a different instance drops the connect. Feature off by default; single-process sandbox unaffected. Ships with OF-07's shared-store work. Done when: shared verifier store; multi-instance OAuth verified.

### OF-07 (Medium) — Rate-limit + AI-spend stores are per-process without `REDIS_URL`
- **Amended 2026-08-01**: there is a **third** per-process store with the same multi-instance caveat — the revocation-state cache in `authService.ts` (`TOKENS_VALID_AFTER_TTL_MS = 15_000`, `authService.ts:171`), which bounds cross-instance convergence of `tokens_valid_after` and the revoked-`jti` set to ~15s. Correct single-process; must be considered alongside the rate-limit and AI-spend stores before `max-instances > 1`.
- **Aliases**: M-1 (KNOWN_ISSUES), L-M11 (SECURITY_STATUS), scrutiny P1-1. Under N instances the effective AI ceiling is N×budget and per-IP limits are per-instance. Code is Redis-pluggable; store failure fails closed (503). **Hard requirement before `max-instances > 1` on any platform.** Done when: shared Redis provisioned wherever the app next deploys; `REDIS_URL` set; documented as required.

### OF-08 (Medium) — No HSTS / HTTPS-redirect / security headers codified on the SPA (PHI) origin
- **Aliases**: OMH-M02 (06-21), OMH-M01 (06-20), L-M16 (SECURITY_STATUS), scrutiny P1-8. **Absorbs OF-20 (staging bucket plaintext website) as of 2026-07-14** — both GCS-hosted SPA origins are out of service under this posture; the requirement survives platform choice. Done when: wherever the SPA is next hosted, HTTP→HTTPS redirect + HSTS (+ nosniff, frame-ancestors) response-header policy, asserted by a post-deploy smoke check.

### OF-12 (Medium; expect High at launch re-triage) — No breach-detection alerting or error-tracking SDK
- **Aliases**: scrutiny P0-8 + P2-2, GTM readiness. No Sentry/equivalent; no alerts on audit anomalies or repeated login failures; no named owner. A forensic substrate without detection does not reliably start an HBNR 60-day breach clock — that clock only matters once real users exist. Done when: error tracking in prod + alerting on audit/login anomalies + named owner + runbook section.

### OF-13 (Medium) — SendGrid BAA status unconfirmed; PHI-free email policy unverified
- **Aliases**: SECURITY_STATUS §6 BAA "TBD" row, scrutiny P0-7. SendGrid is not HIPAA-eligible by default; sandbox email is transactional to founder/test accounts only. Done when: SendGrid BAA confirmed **or** replaced **or** documented + tested PHI-free-templates policy.

### OF-15 (Low; product decision) — Upgrade button is a billing stub
- **Aliases**: L-1 (KNOWN_ISSUES), scrutiny P0-5. `src/components/settings/PlanSection.tsx` toasts "not available yet"; no Stripe in deps. Harmful only when non-founder eyes see the app; the billing-or-remove-CTA decision (P0-5) can be made any time. Done when: live checkout + webhooks, **or** the CTA is removed.

---

## Revision 2026-12-14 — findings from the sign-in and dashboard review

Eight findings added (OF-50–OF-57), all fixed the same day on branch
`feat/login-dashboard-improvements`. Sources: browser measurements of the
sign-in page and the post-login dashboard (isolated headless Chrome against the
local stack) and three code reviews (sign-in frontend, sign-in backend,
dashboard).

| ID | Title | Severity | Status |
|---|---|---|---|
| OF-50 | A wrong password ran the session-recovery path | Medium | Fixed 2026-12-14 (branch) |
| OF-51 | Deactivated/demo accounts distinguishable before the password check; equaliser hash under-costed | Medium | Fixed 2026-12-14 (branch) |
| OF-52 | Reset / verification email endpoints never counted by their limiter | Medium | Fixed 2026-12-14 (branch) |
| OF-53 | Health Guide chat 401 after sign-in until reload | Medium | Fixed 2026-12-14 (branch) |
| OF-54 | Session restore: two round trips, a doomed request for signed-out visitors, no timeout | Low | Fixed 2026-12-14 (branch) |
| OF-55 | Sign-in form: unreachable validation, lost focus, unsupported claims | Medium | Fixed 2026-12-14 (branch) |
| OF-56 | Dashboard: failed load looked like an empty account; nav and loading defects | High | Fixed 2026-12-14 (branch) |
| OF-57 | Chart and PDF libraries preloaded on every page | Medium | Fixed 2026-12-14 (branch) |

## Revision 2026-12-13 — findings from the re-entry analysis

Three findings added (OF-47–OF-49), all fixed the same day on this branch. Source:
the 2026-12-13 re-entry analysis (its N1–N3); OF-47 reproduced by running the
redactor on a sample extraction response, OF-48 traced through `ocrService` →
`labUploadController`.

| ID | Title | Severity | Status |
|---|---|---|---|
| OF-47 | AI extraction redacted its own JSON; 5-digit numbers broke the parse | High | Fixed 2026-12-13 (branch) |
| OF-48 | AI-extracted lab results dated the day of upload | High | Fixed 2026-12-13 (branch) |
| OF-49 | Haiku 4.5 costed at Haiku 3.5's price | Low | Fixed 2026-12-13 (branch) |

## Revision 2026-09-01 (b) — findings from the first browser QA pass

Nine findings added (OF-38–OF-46), four of them fixed in the same session. Source: a
Claude-in-Chrome QA pass against the local sandbox, run from the prompt in
`prompts/`-style form and delivered as
[`qa-reports/QA_REPORT_2026-09-01.md`](./qa-reports/QA_REPORT_2026-09-01.md) (20 defects
filed). Every High-and-above claim was verified against the code and the backend log before
it entered this ledger; several were reclassified.

| ID | Title | Severity | Status | QA ref |
|---|---|---|---|---|
| OF-38 | Auth limiter counted `/refresh`+`/me`; client retried 429s → login lockout | **High** | Fixed on branch | D-1 (+D-2, D-13, D-16 triggers) |
| OF-39 | 19 date defaults / labels derived from UTC — evening entries stored dated tomorrow | Medium (High at launch) | Fixed on branch | D-10 |
| OF-40 | Goal baseline seeded from its target → false 100% / auto-Achieved | Medium | Fixed on branch | D-5 |
| OF-41 | Dashboard "Add manually" opened with an empty biomarker list | Medium | Fixed on branch | D-4 |
| OF-42 | Failed sign-out is silent; refresh cookie survives | Low (Medium at launch) | Fixed 2026-09-02 (on this branch — move to §Closed on merge) | D-3 |
| OF-43 | Knowledge Base search matches names only; no empty state | Low | Open | D-7 (reclassified) |
| OF-44 | Goals summary tiles never refetched | Low | Fixed 2026-09-02 (on this branch — move to §Closed on merge) | D-12 |
| OF-45 | Trend card: data-point count excludes current reading; no dark theme | Low | Open | D-11, D-18 |
| OF-46 | Regex fallback lab parser is wrong at high self-scored confidence | Low (Medium at launch) | Open | D-8 |

**Not ledgered, and why.** D-6 and D-9 (AI guidance 500, chat "unavailable") were **environmental**:
the backend log shows every Anthropic call failing upstream with
`400 invalid_request_error — "Your credit balance is too low"`. Restore credits, then re-run QA
§B.6, §H and §F with a real lab PDF — the Claude extraction path has still never been exercised.
D-15 (stack traces in 422 bodies) is `config.isDevelopment`-gated and does not ship. D-14 confirms
what OF-30 already records: a range-less biomarker cannot be created manually, so that fix is
defence in depth. D-17, D-19, D-20 are Low and were not independently verified.

**Theme worth naming — silent failure.** Five separate flows in the QA run (forgot-password,
sign-out, AI guidance, data export, Knowledge Base search) either showed nothing or showed
success while the underlying request failed. OF-38 removes the failures the tester actually hit;
OF-43 records the silent path that remains (OF-42 fixed 2026-09-02). The pattern — log at ERROR, tell the
user nothing — is worth a single cross-cutting pass rather than four tickets.

---

## Revision 2026-09-01 — findings added from a targeted prompt re-run

Six findings added (OF-32–OF-37). Five are new; **OF-37 is a back-fill** — a Medium raised on
2026-06-16 that was never swept into this ledger and is still true at HEAD.
application code is `5e067db` (2026-07-14). All five were surfaced by re-running three prompts whose
*checks* changed on 2026-09-01, after a citation audit found the FHIR and `usageTracker` citation
blocks pointing at code that had moved underneath them. Sources:
`security-reviews/01-database-schema-review.md`, `41-fhir-lab-integration-review.md`,
`42-ai-cost-control-review.md`, and `prompts/_drift-audit-2026-08-01.md` §Addendum.

| ID | Title | Severity | Why it was invisible before |
|---|---|---|---|
| OF-32 | `user_encryption_keys` has no RLS DELETE policy | Low (**High** at OF-16) | The 2026-08-01 inventory was scoped to UPDATE gaps only |
| OF-33 | FHIR per-row fallback amplifies systemic failures; chunk error discarded | Low (Medium if enabled) | `importObservations` was named in no prompt and no review |
| OF-34 | A fully-failed FHIR import is recorded as a clean sync | Low (Medium if enabled) | Same |
| OF-35 | Raw DB error strings returned on the FHIR partial-failure path | Low | Same |
| OF-36 | Monthly upload quota is refundable by deleting the file | Low (Medium with a paying user) | Only visible when all six usage counters are enumerated together |
| OF-37 | Untrusted FHIR Observation `value`/`id` not type-validated | **Medium** (High if enabled) | Raised 2026-06-16, never swept into this ledger — see below |

**Theme worth naming — a stale citation is a coverage gap, not a cosmetic defect.** `c7c28e6`
(2026-06-20) extracted `importObservations` out of `syncLabResults`, shifting `labSyncService.ts` by
−60/+119 lines. The 2026-08-01 drift audit marked prompts 41 and 46 "clean". The consequence was not
that a reader followed a wrong line number; it was that a chunked-transaction PHI write path with a
per-row failure fallback existed for ten weeks without appearing in **any** prompt or **any** of the
28 reviews. Three of the five findings above come from that one unreviewed function.

`scripts/check-docs.mjs` gained a symbol-anchoring check on 2026-09-01 for exactly this reason: the
prior guard verified that a cited line *existed*, never that it was the *right* line, so the drift
was CI-green throughout.

**A reconciliation gap worth checking, stated conservatively.** OF-37 was raised on 2026-06-16 as
F-1 of the prompt-41 review, is still true at HEAD, and had never entered this ledger. The 2026-07-11
reconciliation that created this file swept `SECURITY_STATUS.md` and `KNOWN_ISSUES.md` — the two docs
that were contradicting each other in P0-6 — but there is no record of the **per-prompt security
reviews** being swept alongside them.

A spot-check found ~20 findings graded Medium or higher across the 28 review files. Several were
verified as genuinely closed (prompt 09's untracked Document AI spend, closed by `1047506`; prompt
13's `hono` advisory, tracked as OF-21) or tracked under different wording or a legacy alias, so a
keyword scan **overstates** the gap and no count is asserted here. What is established is one
concrete instance — OF-37 — found by reading the code rather than the docs.

**Recommended, not performed:** a one-time reconciliation pass over the Medium-and-above findings in
`security-reviews/` predating 2026-07-11, resolving each to closed / already-ledgered / newly-ledgered.
That is a bounded piece of work (~20 items) and it is the only way to make this ledger's "single
authoritative list" claim true for the pre-ledger period. Until it is done, treat pre-2026-07-11
review findings as *possibly* unledgered rather than assuming absence means closed.

**Closing note on OF-24's class.** The 2026-09-01 run of prompt 42 enumerated all six usage counters
and confirmed OF-24 is the *complete* remaining instance, not a sample: only `aiChatsToday`
(protected by L-35) and `aiGuidanceToday` (OF-24) count audit rows; the other four count domain rows
that exist only on success. Fixing OF-24 closes the class. OF-36 is a different shape and is not
closed by it.

---

## Revision 2026-08-01 — findings added from the prompt-library refresh

Four findings were added (OF-24–OF-27) and two existing entries amended (OF-06, OF-07). None came
from new code — all four are pre-existing conditions surfaced by re-running the prompt library
against HEAD and by a full RLS policy inventory. Sources: `prompts/_drift-audit-2026-08-01.md`,
`security-reviews/44-token-revocation-review.md`.

| ID | Title | Severity | Note |
|---|---|---|---|
| OF-24 | Blocked/failed AI-guidance requests consume daily quota | Low (Medium with any real user) | The L-35 fix exists on the chat path and was never mirrored to guidance |
| OF-25 | `revoked_access_tokens` has no RLS UPDATE policy but is `upsert`ed | Low | Structural fact confirmed; runtime failure **unverified** |
| OF-26 | Two maintenance jobs UPDATE tables with no RLS UPDATE policy | Low (**High** at launch) | Potential irreversible PHI loss in biomarker consolidation |
| OF-27 | Plan gate issues six count queries per gated request | Low | Performance only |

**Theme worth naming:** OF-22 was not a one-off. Three more tables have the same shape — code
issues an UPDATE-flavored statement against a table whose RLS policy set omits UPDATE — and the
class is invisible in dev because dev connects as BYPASSRLS. The standing rule now recorded in
`DATA_MODEL.md` and `prompts/01-database-schema.md`: **every table that is row-locked or updated
needs an UPDATE policy, even if it looks like it is never `UPDATE`d — and review under the same DB
role production uses.**

---

## Re-triage disposition — 2026-07-14 sandbox posture

| ID | Was (2026-07-12) | Now | Why |
|---|---|---|---|
| OF-01 | **Critical**, Open | **High**, Open | Billing disabled suspends the APIs behind the key — not "exercisable now"; hazard is silent re-arm. Key deletion in IAM is a hard gate on any GCP return. |
| OF-03 | High, Open | **Low**, Open (sunset) | No production, no marketing; residue confined to a suspended, decaying instance. Close on confirmed instance deletion, then merge PR #227. |
| OF-04 | High, Open | **Dormant (High)** | Takeover exposure requires users. Recommended sandbox build item. |
| OF-05 | High, Open | **Dormant (High if enabled multi-instance)** | Needs a multi-instance deploy to be broken; feature off by default. |
| OF-06 | Medium, Accepted | **Low**, Accepted | Overshoot needs concurrent third-party traffic. Trigger unchanged: High + launch blocker when billing ships. |
| OF-07 | Medium, Open | **Dormant (Medium)** | Per-process stores are correct single-process; required before `max-instances > 1` anywhere. |
| OF-08 | Medium, Open | **Dormant (Medium)**, absorbs OF-20 | No deployed SPA origin exists. |
| OF-09 | Medium, Accepted | **Low**, Accepted | DB outage + fresh revocation + attacker-held token ≈ nil in sandbox. Re-rate at launch. |
| OF-10 | Medium, Open | **Low**, Open | Single-user XSS hardening; still valid code work. Re-rate Medium at launch. |
| OF-11 | Medium, In progress | **Closed 2026-07-14** | Workflow + root `.gitignore` landed (`8ec3989`); `backend/.gitignore` leak-shape patterns landed with this ledger revision. Scan-green criterion lives in OF-01. |
| OF-12 | Medium, Open | **Dormant (Medium; likely High at launch)** | Detection matters when there are users to breach. |
| OF-13 | Medium, Open | **Dormant (Medium)** | Vendor paperwork for real-user PHI email. |
| OF-14..OF-19, OF-21 | Low | **Low** (unchanged) | Environment-independent debt/accepted residuals; OF-20 merged into OF-08. |
| OF-15 | Low, Open | **Dormant (Low; product decision)** | CTA honesty matters only with non-founder eyes. |
| OF-20 | Low, Open | **Merged into OF-08** | Staging GCS website out of service; requirement folded into the launch edge-config item. |
| OF-23 | — | **Medium**, Open (new) → **Closed same day** | Upload flows were dead in the sandbox: `storageService` was GCS-only with no local fallback. Fixed by the local encrypted backend — see Closed findings. |

## Legacy-ID crosswalk (2026-07-11 reconciliation — severities as of that date)

| Old ID (doc) | This ledger | Severity change (at 2026-07-11) |
|---|---|---|
| — (in no ledger; OMH-C01, 2026-06-21 assessment) | **OF-01** | **new Critical** |
| H-3 (KNOWN_ISSUES) / 🟡 controls note (SECURITY_STATUS) | OF-02 | High (STATUS had no numbered finding) — **CLOSED 2026-07-11**, `1047506` |
| L-3 (KNOWN_ISSUES) / L24 ops note (SECURITY_STATUS) | OF-03 | **Low → High** |
| — (in no ledger; scrutiny P0-4) | OF-04 | **new High** |
| H-2 (KNOWN_ISSUES) / L-39 (SECURITY_STATUS) | OF-05 | Low → High (KNOWN_ISSUES was right) |
| H-1 (KNOWN_ISSUES) / M-L34/L36 (SECURITY_STATUS) | OF-06 | **High → Medium** (conditional: High when billing ships) |
| M-1 (KNOWN_ISSUES) / L-M11 (SECURITY_STATUS) | OF-07 | Low → Medium |
| OMH-M02 (06-21) / OMH-M01 (06-20) / L-M16 (SECURITY_STATUS) | OF-08 | Low → Medium |
| M-3 (KNOWN_ISSUES) | OF-09 | unchanged Medium |
| M-4 (KNOWN_ISSUES) | OF-10 | unchanged Medium |
| OMH-M01 (06-21) | OF-11 | new Medium (fix in progress) |
| — (scrutiny P0-8/P2-2) | OF-12 | **new Medium** |
| — (SECURITY_STATUS BAA "TBD"; scrutiny P0-7) | OF-13 | new Medium |
| M-2 (KNOWN_ISSUES) | OF-14 | Medium → Low |
| L-1, L-2, L-4 (KNOWN_ISSUES); L-13, L-40 (SECURITY_STATUS); OMH-L02 (06-21) | OF-15..20 | unchanged Low |
| M-5 (KNOWN_ISSUES) | OF-21 | Medium → Low |

## Closed findings

### OF-23 — File upload hard-depended on GCS; upload flows nonfunctional in the GCP-less sandbox (CLOSED 2026-07-14)
- **Was**: Medium · availability / product (sandbox ops) · opened earlier the same day by the sandbox re-triage
- **Closed by**: the commit landing this ledger revision (branch `feat/local-storage-backend-2026-07-14`) — `storageService.ts` became a backend-selecting façade over `services/storage/` (`gcsBackend.ts` = the GCS code moved intact; `localBackend.ts` = AES-256-GCM-encrypted blobs under `backend/.local-storage`, sealed with the master PHI key in an `OMHL | version | iv(16) | tag(16) | ciphertext` envelope; tmp+rename writes; storage-key shape + containment validation). `STORAGE_BACKEND=local|gcs`, dev default `local`; **production/staging refuse `local` at boot** — ephemeral deployed disks must not hold PHI files. Zero caller churn.
- **Verification (2026-07-14, no GCP credentials, server under the NOBYPASSRLS `omh_app` role)**: SBC upload via the regex fallback → encrypted `OMHL` blob on disk (0 plaintext hits for the plan name; size = plaintext + 37) → byte-identical download (matching SHA-256) → unauthenticated download 401 → tampered-blob probe detected (server-side GCM stream error logged) → delete removes the blob (re-download 404, re-delete 404 — idempotent). Plus 17 unit/guard tests; backend suite 745 green.
- **Residuals**: (a) no Playwright UI upload spec yet — the verified journey is API-level; (b) the lab-report PDF route hard-requires `ANTHROPIC_API_KEY` (no regex fallback; SBC is the keyless upload path) — an AI-config dependency, not storage.

### OF-11 — CI secret scan was working-tree-only (CLOSED 2026-07-14)
- **Was**: Medium (Low after the 2026-07-14 re-triage) · detection · **Alias**: OMH-M01 (2026-06-21)
- **Fact**: `ci.yml` runs `gitleaks detect --no-git` (working tree only), so the OF-01 key in history passed the gate green, and the ignore patterns missed the leaked filename shape (`*.json.json`).
- **Closed by**: `8ec3989` (nightly full-history gitleaks workflow — `.github/workflows/secret-history-scan.yml`, daily 07:17 UTC + `workflow_dispatch`, full-clone scan with `.gitleaks.toml`; root `.gitignore` broadened) **+ the commit landing this ledger revision** (`backend/.gitignore` patterns closing the leaked shape: `*.json.json`, `gcp-*key*.json*`, `*serviceaccount*.json`).
- **Residual (by design)**: the nightly scan stays **red** until OF-01 closes — it is OF-01's regression guard (OF-01 done-when #4).

### OF-22 — Refresh-token rotation broken under enforced RLS (FOUND & FIXED 2026-07-12)
- **Was**: Critical · production availability + spurious mass session revocation · **Found by**: the e2e CI job's first real run (PR #226) — the suite passed locally against a BYPASSRLS dev role and failed in CI against the NOBYPASSRLS role, i.e. the PRODUCTION posture.
- **Fact**: `sessions` had SELECT/INSERT/DELETE policies but no UPDATE policy. PostgreSQL applies UPDATE-policy checks to `SELECT … FOR UPDATE` row locks, so under FORCE RLS the refresh-rotation lock in `authService.refreshTokens()` saw ZERO rows. Confirmed with psql as `omh_app`: plain SELECT sees the session row, `FOR UPDATE` returns nothing.
- **Impact**: since the omh_app NOBYPASSRLS cutover, every production token refresh (a) 401'd — logging the user out when the 15-minute access token expired — and (b) was misclassified as token REUSE, firing the M-1 compromise detector: `revokeAllUserTokens()` destroyed ALL the user's sessions and stamped `tokens_valid_after`, killing in-flight access tokens across devices.
- **Fix**: migration `20260712_add_sessions_update_policy` (+ two live-PG regression tests in `rls.test.ts` pinning the exact lock shape in admin and user contexts); companion frontend fix single-flights `authApi.refreshToken` so parallel boot refreshes (React StrictMode, multi-tab) can't race the single-use rotation.
- **Deploy note (updated 2026-07-14)**: moot under the sandbox posture — there is no live prod (billing disabled). The fix is on master and ships with any future deploy; the post-deploy verification step stands (log in, wait >15 min, confirm the session silently renews).

### OF-02 — Document AI OCR spend has no dollar cap (CLOSED 2026-07-11)
- **Was**: High · cost governance · **Aliases**: H-3 (KNOWN_ISSUES), "Document AI dollar accounting 🟡" (SECURITY_STATUS §5), scrutiny P0-2
- **Closing commit**: `1047506` — `trackDocumentAIUsage()` accrues per-page OCR cost (`DOCUMENT_AI_COST_PER_PAGE_USD`, default $0.0015) into the same daily global + per-user accumulator as Claude spend, recorded the moment Google returns; the existing `aiSpendGuard` 503 fail-closed gate on every OCR entry route now bounds OCR dollars too.
- **Verification**: tests prove OCR spend trips the global cap (refuse, scope `global`), trips the per-user cap without blocking other users, and small jobs accrue without blocking (`backend/src/services/aiCostTracker.test.ts`); backend tsc clean.
- **Residual**: the accumulator remains per-process without `REDIS_URL` — that ceiling-inflation is OF-07 (now dormant).

## Closed since the fb2cd32 ledgers (for the avoidance of doubt)

| Finding | Closed by |
|---|---|
| OMH-L02 2026-06-20 (dompurify range) | `0dadd8d` + lockfile fix `762ce62` |
| OMH-L03 2026-06-20 (staging deploy not CI-gated) | `0dadd8d` (`needs: [ci, build-and-deploy]`) |
| OMH-L04 2026-06-20 (no consent at registration) | `0dadd8d` (+ migration `20260620_add_registration_consent`) |
| OMH-L05 2026-06-20 (sub-processors undisclosed) | `0dadd8d` (/privacy + /terms pages, DRAFT copy) |
| OMH-I01 2026-06-20 (no-Origin CORS) | Accepted + documented in `0dadd8d` |
| OMH-L03 2026-06-21 (consent not validated at API boundary) | `0456c50` — `schemas.auth.register` requires `acceptedTerms: z.literal(true)` |

---

## Ledger protocol

1. **Add** a finding here first (next OF-nn), then link from other docs. Never assign a severity anywhere else.
2. **Close** by moving the entry to a dated "Closed" section with the closing commit and verification evidence; update the counts in the header.
3. **Accepted** findings must carry a written re-evaluation trigger — "accepted" without a trigger is not a status.
4. Any doc refresh that touches security posture must reconcile against this file at generation time and cite its **Last updated** date.
5. **Posture changes** (deploy target, user base, cloud provider) get a dated §Posture entry plus a full old→new disposition table; **Dormant** items must each carry a reactivation severity, and the global reactivation triggers must be stated in §Posture. The header names the active posture.
