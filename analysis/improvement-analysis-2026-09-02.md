# OwnMyHealth — Structural Improvement Analysis

**Date:** 2026-09-02 · **HEAD:** `2cb67b9` · **Posture:** sandbox, no deployment target

> **What this is.** Not a bug list — the ledger already holds 46 findings. This is an analysis of the
> *shapes* in the codebase that keep generating those findings, and where a change to the shape buys
> more than fixing another instance. It comes from one full day inside the code: the prompt-library
> citation audit, the targeted security re-run, triaging the first browser QA pass against the code
> and the server log, and fixing four of its defects. Every claim below carries a path or a number;
> the numbers are from scripted sweeps against HEAD, not impressions.
>
> **How to read it.** §2 is the core — seven structural findings, each with evidence, the ledger
> items it explains, the improvement, and an effort/impact call. §3 is domain-specific. §4 turns
> the recurring bug classes into guards. §5 is the roadmap.

---

## 1. The shape of the codebase

| | Frontend | Backend |
|---|---|---|
| Source | 39,391 lines · 153 files | 37,635 lines · 111 files |
| Tests | 5,834 lines · 39 files (**15%** of source) | 17,891 lines · 67 files (**48%** of source) |
| Largest file | `GoalTrackerPanel.tsx` 1,203 | `biomarkerPatterns.ts` 2,255 |
| Stack | React 18, Vite, Tailwind, recharts 3, jsPDF, **pdfjs-dist + tesseract.js** | Express 4, Prisma 7 (pg adapter), zod, express-rate-limit 8 |
| Routing | hand-rolled (`pushState`/`popstate`, 15 sites) | — |
| Data layer | none (`useApi.ts` exists with **0 importers**) | — |
| Build | `pdf` chunk 939 kB (277 gz) · `charts` 491 kB (148 gz) · `html2canvas` 200 kB | — |

Where the size is: the ten largest frontend files are five insurance components (750–834 lines each),
the goal tracker, two client-side document parsers (`labReportParser.ts` 1,079, `documentParser.ts`
912), the client-side insurance knowledge engine (979), and the PDF report generator (683). On the
backend: a 2,255-line OCR pattern table, a 1,830-line `authService`, a 1,619-line `pdfParser`, and
four controllers between 950 and 1,360 lines.

What is *good* and should not be touched casually: RLS discipline (zero bare `prisma.*` calls outside
`withRLSContext`/`withRLSTransaction` in any controller, service or route), audit coverage (every
domain controller logs; provider/patient routes log 13–18 times each), validation coverage (`validate()`
on nearly every route), a real error hierarchy (14 classes), 57 indexes on 19 models, and an
accessibility baseline the QA pass called out as better than most apps at this stage (140 ARIA
attributes, 15 consumers of `useFocusTrap`, a regression suite for dialog semantics).

---

## 2. Seven structural findings

### F1 — There are two document-extraction pipelines, and both are live

**Evidence.** The browser ships its own extraction stack: `src/utils/biomarkers/labReportParser.ts`
(1,079 lines), `src/utils/documents/documentParser.ts` (912), `src/utils/insurance/sbcParser.ts`,
`src/utils/pdf/pdfWorker.ts`, backed by `pdfjs-dist` and `tesseract.js` — a full OCR engine in the
client. The server has the parallel stack: `services/pdfParser.ts` (1,619), `services/sbcExtraction.ts`
(1,040), `services/claudeExtraction.ts`, `services/ocrService.ts` (603), and the 2,255-line
`biomarkerPatterns.ts`. Both are reachable from the UI: the dashboard offers a "PDF Upload (Local
OCR)" modal (five entry points open it) and a "Lab Upload (Server OCR)" modal side by side.

**Consequence.** Two implementations of the same domain logic diverge silently. The UTC-date class
had to be fixed in *both* `labReportParser.ts` and the server-side path (OF-39). Reference-range
assignment differs by pipeline (see F2). Extraction-quality defects (OF-46) have two homes. The
client pays 939 kB of PDF/OCR code for a capability the server also has, and the audited, Claude-backed
path is the server one.

**Improvement.** Choose one. The server pipeline is the audited one, the one with the fail-closed
BATCH audit row, and the one Claude improves; the client pipeline's only unique property is that the
document never leaves the browser. If that property matters as a product promise, keep the client path
as an explicit, labelled "private mode" with its own reduced scope; otherwise retire it and delete
~3,000 lines plus two heavy dependencies. Either way, a *single* reference-range and date-normalisation
module must feed whichever path survives.

**Effort M · Impact High** (correctness, bundle, and every future extraction fix lands once).

### F2 — Biomarker reference data has five sources of truth

**Evidence** (measured at HEAD):

| Source | What it holds | Size |
|---|---|---|
| `src/data/measurementOptions.json` | the manual-entry catalog: name, unit, default range, per category | **263 names, 27 categories** |
| `src/data/biomarkerDirections.ts` | clinical direction (higher/lower is better, target band) | **46 names** |
| `backend/src/services/data/biomarkerDefinitions.ts` | PDF-parse definitions: aliases, unit ranges | **72 entries, 198 aliases** |
| `backend/src/services/biomarkerPatterns.ts` | OCR regex patterns | **183 names** |
| `backend/src/services/fhir/loincMapper.ts` | LOINC → biomarker name | laboratory codes only |

Cross-coverage: of the 263 catalog names, **72** are recognised by the backend definitions (the other
191 get the `{ min: 0, max: 1000 }` fallback range when they arrive via a PDF, `pdfParser.ts:1046`);
**152** are recognised by the OCR patterns; **46** have a direction entry. So "improving" / "worsening"
on a trend card is semantically grounded for **17%** of the catalog and falls back to the in-range-band
rule for the rest (`trendCalculations.ts:79`).

**Consequence.** The same marker can carry a different reference range depending on whether it was
typed, PDF-parsed, OCR'd or synced from FHIR. Trend arrows are uninformative for most markers. OF-30
(range-less biomarkers) and the QA's "same reference range applied to every row" (OF-46) are both
downstream of there being no canonical answer to "what is the range for X in unit U".

**Improvement.** One registry — `{ canonicalName, aliases[], loinc?, category, units[], rangesByUnit,
direction, description }` — as a single module in a shared package (F4). Generate from it: the manual
catalog, the direction map, the parser definitions, and the OCR name list. Add a CI completeness check:
every catalog entry has a range and a direction, every alias is unique. The FHIR mapper's LOINC codes
become the bridge that makes synced labs land on the same row as typed ones.

**Effort M–L · Impact High** (clinical correctness; every downstream feature simplifies).

### F3 — The frontend has no data layer, so every component grew its own

**Evidence.** `src/hooks/useApi.ts` — 276 lines of loading/error/refresh/PHI-cleanup hooks written for
exactly this purpose — has **zero importers**. Instead, 22 of the 26 components that use `useEffect`
fetch directly from an API module. `Dashboard.tsx` owns the shared state and threads **24 props** into
`CategoryContent` and **19** into `DashboardModals`. `useBiomarkerData.ts` (600 lines) is the de-facto
store for one page. There is no cache and no invalidation model.

**Consequence.** Stale derived data (OF-44: goal tiles fetched once, never refetched); duplicated
requests on every navigation; every component reinvents loading and error states — which is where the
silent-failure pattern (F7) lives; the Dashboard's prop fan-out makes any new feature touch three files.

**Improvement.** Adopt TanStack Query. Define query keys per domain (`['biomarkers']`, `['goals']`,
`['goals','summary']`, `['plans']`), invalidate on mutation, and let components subscribe. Migrate page
by page, Goals first (it closes OF-44 as a side effect), then the Dashboard. `useBiomarkerData` becomes
a thin set of mutations. Delete `useApi.ts`.

**Effort M · Impact High** (closes a class, shrinks the largest components, removes the prop fan-out).

### F4 — No shared contract between frontend and backend

**Evidence.** `src/types/index.ts` (465 lines) plus per-module interfaces in `src/services/api/*.ts`
hand-mirror backend response shapes. The mirror drifts: `GoalTrackerPanel.tsx:57` carries a comment —
*"The service type HealthGoalData doesn't declare progressHistory even though the backend includes
it"* — and extends the type locally; there are 9 `as unknown as` casts. Meanwhile the backend already
validates every route body with zod (`middleware/validation.ts`, 957 lines): **the contract exists, it
is just not exported.**

**Consequence.** Drift is silent until a component reads a field that isn't there. The prompt library's
"citation drift" problem exists between the two halves of the app too, with no guard.

**Improvement.** A `shared/` package containing the zod schemas — request *and* response — imported by
backend validation and consumed on the frontend via `z.infer`. Types stop being written by hand. The
second step, if wanted, is OpenAPI generated from the same schemas and a generated client. Start with
the three domains that drifted (goals, biomarkers, insurance).

**Effort M · Impact High** (removes an entire bug class; gives reviews one contract to cite).

### F5 — Routing is hand-rolled

**Evidence.** No router dependency. `App.tsx` and `Dashboard.tsx` implement navigation with
`window.history.pushState`, a `popstate` listener and a 46-line `categoryRouting.ts` path map
(`Dashboard.tsx:106`).

**Consequence.** The QA pass's D-17: the URL does not change on login/logout, category pages are not
addressable, the back button misbehaves. Some navigations are full page loads, which is what fed the
refresh+me storm behind OF-38. There is no route-level notion of guards, layouts or code-split
boundaries — `React.lazy` is used in two files by hand.

**Improvement.** React Router (data router) or TanStack Router. Routes become the source of truth for
pages, guards (`RoleGuard` already exists as a component), lazy chunks and — the product win — stable
URLs: a provider-shareable link to a specific biomarker's trend, a bookmarkable insurance plan.

**Effort M · Impact Medium–High.**

### F6 — The backend is two architectures, plus two god modules

**Evidence.** Ten domains use `controllers/*.ts`. Three do not: `adminRoutes.ts` (1,062 lines, **11
inline handler bodies**), `providerRoutes.ts` (768, 7 inline), `patientRoutes.ts` (7 inline) — a
quarter of the API's business logic lives in route files. Separately, `authService.ts` is 1,830 lines
with **55 exports** spanning tokens, sessions, passwords, lockout, email verification, password reset,
email change, the demo user and the session-cleanup scheduler; `settingsController.ts` (1,364 lines)
spans profile, notifications, health profile, data export, delete-all and account deletion.

**Consequence.** Route-inline logic is harder to unit-test — the limiter test written this week had to
mock fourteen controller exports through a Proxy just to mount the router — and harder to review; the
security reviews cite `providerRoutes.ts:268` for an `upsert`. God modules make every auth change a
read of 1,800 lines.

**Improvement.** Mechanical, test-backed: extract `adminController`, `providerController`,
`patientController` (the route files keep wiring only). Split `authService` along its natural seams
(sessions/tokens · credentials+lockout · verification/reset/email-change flows · demo). Move export and
deletion out of `settingsController` into a `dataPortabilityController` — they are the HIPAA §164.524/526
surface and deserve their own file and review prompt (29).

**Effort M · Impact Medium** (no behaviour change; large maintainability and reviewability gain).

### F7 — Silent failure is a pattern, not a set of incidents

**Evidence.** The QA pass found five flows that showed nothing or showed success on a failed request.
The code confirms the shape: components log at ERROR with an opaque payload (`[Settings] Data export
failed Object`) and set no UI state — `Dashboard.tsx` has 3 `catch` blocks and 0 error states,
`ExportMenu.tsx` 3 and 1. `useErrorNotification` exists with 2 importers. There is no toast or
notification primitive. On the server, the logger writes JSON but there is **no request correlation
id** — nothing ties a failed click to a server log line, which is why triaging the QA report meant
grepping timestamps.

**Consequence.** Users are told nothing (D-2, D-6, D-13), or the opposite of the truth (D-3 sign-out).
Support is guesswork.

**Improvement.** Three small pieces that compound: (1) backend request-id middleware — generate or
accept `X-Request-Id`, put it in the logger context, echo it in every error body; (2) a single
`notifyError(err)` path on the frontend, called by default from the API client's failure branch so
*every* failed mutation surfaces a toast carrying the request id unless a component opts into inline
rendering; (3) a review rule (or ESLint restriction) — no `catch` in a component that neither rethrows
nor notifies. Closes the UX half of OF-42 and the app-side halves of D-2/D-6/D-13.

**Effort S–M · Impact High** (user trust and supportability, for very little code).

---

## 3. Domain-specific opportunities

### Frontend

- **Formatting is a module, not a habit.** `utils/format.ts` exists, yet 12 files define their own
  `formatCurrency`/`formatDate`, 16 call `toLocaleDateString` directly and 6 construct
  `Intl.NumberFormat` inline. After OF-29 and OF-39 the date family is a known bug class: add ESLint
  `no-restricted-syntax` rules for `toISOString().split('T')`, for `toLocaleDateString(` outside
  `utils/format`, and for `new Date(` on a date-only string. That makes the class un-reintroducible
  rather than re-fixed.
- **Theme via tokens, not raw classes.** Nine component files use `bg-white` with zero `dark:` variants
  (`BiomarkerGraph`, `BiomarkerChart`, `BiomarkerActionPlan`, `BiomarkerInsurancePanel`,
  `EnhancedInsuranceUpload`, `InsuranceGuide`, `InsurancePlanCompare`, `InsurancePlanViewer`, one more).
  A `<Surface>`/`<Card>` primitive carrying the light+dark pair turns the dark-mode audit into a grep for
  `bg-white`.
- **Test the flows the QA pass could not.** Component tests exist for 21 components, but zero for
  `common/` (the shared Modal/Button layer), `files/`, `health/`, `upload/`, `legal/`, `onboarding/`;
  insurance has 17 components and 2 tests. Highest value: both upload pipelines, `HealthGuidePage`'s
  SSE error rendering (the D-9 path is untested), and `HealthNeedsPage`.
- **Bundle.** The chunking is sensible and lazy, but `tesseract.js` is a browser OCR engine shipped for
  a flow the server duplicates (F1), and recharts 3 costs 491 kB for sparklines and a handful of charts.
  If F1 retires client OCR, the `pdf` chunk drops by roughly half; inline-SVG sparklines for the Trends
  cards would defer recharts to the detail views.
- **Product ideas already half-built in the code.** The goals backend stores `progressHistory` but no
  screen renders it (QA noted). The Knowledge Base has a 979-line client engine and 674 lines of
  educational content but searches plan *names* only (OF-43) — indexing the parsed benefits answers
  "what is my copay for a specialist visit" from data the app already holds. The new tri-state range
  badge ("range unknown") is an invitation to prompt for a reference range rather than a dead end.
  Provider-shareable links to a specific trend need F5's stable URLs.

### Backend

- **Configuration as a schema.** `config/index.ts` reads **58** environment variables and hard-requires
  **3**; the rest have silent defaults, and boot-time guards are scattered (RLS assertions in
  `database.ts`, the BAA gate in config, key-length checks elsewhere). A single zod config schema with
  environment-conditional requirements fails at boot with the *whole list* of problems instead of the
  first. Separately, `ANTHROPIC_BAA_ACTIVE=true` sitting in a sandbox `.env` shows the gate is a boolean
  anyone can flip — worth deriving from a dated attestation rather than a flag.
- **One place for AI models.** Two model ids are pinned across nine production sites in five files
  (`claude-haiku-4-5-20251001` for chat, guidance and lab extraction; `claude-sonnet-4-5-20250929` for
  SBC extraction and cost analysis). Both are priced today, but nothing *enforces* that:
  `aiCostTracker.ts:314` silently costs any model it does not know at the sonnet-4-5 fallback rate,
  so the next pin drift mis-costs the budget without a log line. Put
  `config.ai.models.{chat, guidance, labExtraction, sbcExtraction, costAnalysis}` in one place, key the
  pricing table from the same constants, and assert at boot that every configured model has a price.
  Then make provider failures *legible*: the credits outage was invisible until a user clicked — map the
  upstream error class (billing / auth / rate) to a distinct error code so the UI can say "AI is
  temporarily unavailable" truthfully, and add an `ai` check to `/health`.
  *Correction (2026-09-02): an earlier revision of this bullet claimed a third id,
  `claude-sonnet-4-20250514`, was pinned in `expenseController.ts:773` and unpriced. That id appears
  only in a test fixture (`sbcExtraction.test.ts:80`); production pins only the two models above.*
- **Bound the lists.** 45 `findMany` calls in controllers and routes, **12** with `take`.
  `settingsController` 11/0 (the export path — legitimately whole-account), `biomarkerController` 4/0,
  `patientRoutes` 4/0, `healthNeedsController` 3/0. The frontend already pages (`pagination.ts`,
  `fetchAllBiomarkers` with `MAX_BIOMARKER_PAGES`); the server should enforce a default `take` and a
  cursor on every list endpoint so a large account cannot make a single request unbounded.
- **Rate limiting is the wrong primitive for this app.** IP-keyed fixed windows made ordinary use look
  like abuse (OF-38). For authenticated routes key by user; use sliding windows; and move the store to
  Redis before any multi-instance deploy (OF-07). `/refresh` arguably needs no limiter at all — session
  validity is the control.
- **Error codes as a catalogue.** Fourteen error classes exist, but the codes the client branches on
  (`AI_GUIDANCE_FAILED`, `PLAN_LIMIT_EXCEEDED`, `AUTH_RATE_LIMIT_EXCEEDED`) are ad-hoc strings. A typed
  `ErrorCode` enum in the shared package (F4) lets the client exhaustively handle them and lets
  `isPlanLimitError`-style helpers stop string-matching.
- **Email templates as files.** `emailService.ts` (652 lines) holds ten inline HTML templates. Templates
  as files with a dev-only preview route make copy changes reviewable by non-engineers.
- **Schedulers are per-process.** Email, audit cleanup and session cleanup run inside the API process —
  correct for the sandbox, a launch item alongside OF-07.

---

## 4. The classes we keep finding — and the guard for each

| Bug class | Instances so far | Make it un-reintroducible |
|---|---|---|
| UTC vs local date | OF-29, OF-39 (19 live sites), QA D-10 | helpers + ESLint restriction + the two-timezone test matrix (now in CI) |
| RLS policy ≠ command issued | OF-22, OF-25, OF-26, OF-32 | `scripts/check-rls-matrix.mjs`: DROP-aware policy inventory × grep of `upsert`/`update`/`delete`/`FOR UPDATE` per table, in CI (the matrix was built by hand this week) |
| Silent failure | five QA flows, OF-42, OF-43 | request id + default toast + no-silent-catch rule (F7) |
| Stale citations / docs | 66 corrected, 20 baselined | `check-docs` 4a/4b (shipped this week); extend symbol anchoring to reviews |
| Reference-data drift | F2 | single registry + completeness check |
| Counter semantics (quotas) | OF-06, OF-24, OF-36 | one event-sourced counting helper (audit rows filtered by `operation`), not row counts |
| Hard-coded model ids | 9 sites | `config.ai.models` + price-coverage assertion |
| Contract drift FE↔BE | `progressHistory`, 9 casts | shared zod schemas (F4) |

The pattern across the table: every class was first fixed as an instance, then recurred. The guards
are small — the RLS matrix and the ESLint rules are each an afternoon — and each one retires a
category of review finding permanently.

---

## 5. Roadmap

Ordered by leverage per unit of effort. Effort: S ≤ 1 day · M ≤ 1 week · L = multi-week.

### Tier 1 — small, high leverage (do these first)

| # | Change | Effort | Closes / prevents |
|---|---|---|---|
| 1 | Request-id middleware + default error toast + no-silent-catch rule (F7) | S–M | OF-42 UX, D-2/6/13 app side; every future silent failure |
| 2 | `config.ai.models` + pricing coverage assertion + legible provider-error codes | S | unpriced-model drift; "AI unavailable" honesty; `/health` `ai` check |
| 3 | ESLint date restrictions | S | recurrence of OF-29/39 |
| 4 | `check-rls-matrix.mjs` in CI | S | recurrence of OF-22/25/26/32 |
| 5 | Default `take` + cursor on list endpoints | S–M | unbounded queries at scale |
| 6 | Config schema (zod) with boot-time report | S–M | scattered guards; silent defaults |

### Tier 2 — structural, medium

| # | Change | Effort | Closes / prevents |
|---|---|---|---|
| 7 | TanStack Query data layer, Goals then Dashboard first (F3) | M | OF-44; prop fan-out; duplicate fetches; the loading/error-state sprawl |
| 8 | Shared zod contract package, three domains first (F4) | M | FE↔BE drift; enables the typed error catalogue |
| 9 | Extract admin/provider/patient controllers (F6a) | M | testability; review clarity |
| 10 | Per-user, sliding-window rate limits; Redis store | M | OF-38's family; OF-07 |

### Tier 3 — larger

| # | Change | Effort | Closes / prevents |
|---|---|---|---|
| 11 | Single biomarker registry generating all five sources (F2) | M–L | inconsistent ranges; uninformative trends; OF-30/46 family |
| 12 | Retire (or explicitly scope) client-side extraction (F1) | M | ~3k lines, two heavy deps, duplicated parse logic |
| 13 | Router adoption (F5) | M | D-17; shareable URLs; route guards |
| 14 | Split `authService` and `settingsController` (F6b) | M | god-module cost on every auth/portability change |

### Tier 4 — product, once the above lands

Benefit-level Knowledge Base search (OF-43) · goal progress-history view · provider-shareable trend
links · "range unknown" as a prompt to add a range · dark-theme pass via a `<Surface>` primitive ·
component tests for the upload, health and common layers.

### A concrete first week

Day 1: Tier 1 items 2, 3, 4 (each is an afternoon; all three are guards). Day 2: request id +
toast (item 1). Day 3: config schema (item 6) and pagination defaults (item 5). Days 4–5: begin item 7
on the Goals page — it is the smallest domain with a live staleness bug, so the pattern is proven on a
real fix before the Dashboard migration.

---

## Appendix — method and measurements

Measured against HEAD `2cb67b9` on 2026-09-02 with scripted sweeps (`find`/`grep`/`node` over the
tree; `vite build` for the bundle profile). Counts exclude test files unless stated.

- Frontend: 22 of 26 `useEffect`-bearing components fetch directly; `createContext` ×4; catch-vs-error-state
  ratios per component (worst: `Dashboard.tsx` 3/0); 11 inline range comparisons; 19 `toLocaleDateString`
  sites outside `format.ts`; 12 local formatter definitions; 9 `as unknown as` casts; 1 `any`; 5
  `eslint-disable`; component-test coverage by directory as listed in §3.
- Backend: 0 bare Prisma calls outside RLS wrappers; inline `res.status()` sites (max 7, `authController`);
  per-router routes/validate/audit counts; 55 `authService` exports; 58 env reads / 3 `requireEnv`;
  45 `findMany` / 12 bounded; 9 model-id pins; 57 `@@index` on 19 models; no request-id anywhere in
  `app.ts`, `logger.ts` or middleware.
- Reference data: names extracted from each of the five sources and compared case-insensitively
  (definitions matched on any alias).

Companion documents: the findings ledger
([`OPEN_FINDINGS.md`](../New%20Project%20Documents/OPEN_FINDINGS.md)), the QA report
([`QA_REPORT_2026-09-01.md`](../New%20Project%20Documents/qa-reports/QA_REPORT_2026-09-01.md)), and
the July scrutiny set in `analysis/codebase-scrutiny-2026-07/`, whose P0 list this analysis does not
replace — it sits underneath it.

---

## Progress — 2026-09-02

Tier 1 shipped on `docs/prompt-library-and-doc-refresh-2026-08-01`, one commit per item, each with tests and CI guards:

| Item | Commit | What landed |
|---|---|---|
| 4 RLS policy × command guard | `e664c90` | `scripts/check-rls-matrix.mjs` in CI; 3 known gaps ledgered, may only shrink |
| 3 UTC date-only lint rule | `3c408e3` | ESLint restriction; last 13 sites cleared |
| 2 AI models / pricing / legible errors | `1977933` | `config.ai.models`, boot pricing check, `AI_PROVIDER_*` codes, `/health` `ai` |
| 1 Request ids + default toast + no silent catch | `418f66d` | `X-Request-Id` end to end; `ToastProvider`; empty-catch lint in component code |
| 5 Bounded list reads | `6d03842` | `LIST_CAPS`, summary via `groupBy`, paged relationship lists, `check-bounded-queries.mjs` (cursor pagination deferred — page/limit is the contract every consumer speaks) |
| 6 Config schema + boot report | `b81e82a` | `config/envSchema.ts`, whole-list `ConfigurationError`, `check-env-schema.mjs` |
| 5 follow-up: AI health context | `5239832` | counts from SQL, capped detail rows; 6 ledgered reads removed |
| OF-42 server half + one toast per failure | `656b44a` | cookies cleared in `finally`; Dashboard on the shared toast |
| Tier 2 · 7 TanStack Query (F3) | `a6da910` + this | Goals: `hooks/queries/healthGoals.ts`, panel subscribes, closes OF-44, `useApi.ts` deleted. Dashboard: `hooks/queries/biomarkers.ts`; `useBiomarkerData` (600 → 400 lines) is mutations over the cached lists; cache wiped on logout. Prop fan-out (24/19 props) remains for a later pass. |

Correction to §3 (commit `bfa72bf`): the "unpriced sonnet-4 pin" claim was wrong; see the inline note.
