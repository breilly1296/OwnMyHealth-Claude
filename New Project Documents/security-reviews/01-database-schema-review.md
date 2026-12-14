# Database Schema & RLS Review — 2026-09-01

> **Targeted re-run of the 2026-08-01 review**, at HEAD `478b98b`. No application code has changed
> since `5e067db` (2026-07-14) — this re-run was triggered by a **prompt change, not a code change**.
> On 2026-09-01 prompt 01's UPDATE-policy check was widened past the row-lock symptom (OF-22) to the
> general invariant: *every FORCE-RLS table needs a policy for every command its code actually
> issues*, including Prisma `upsert` conflict branches and maintenance-job `update`/`updateMany`.
> The prior review could not have found the class it now prescribes, because its only verification
> step was `Grep "FOR UPDATE"`.
>
> Everything below is the output of running that widened check. The prior review's schema findings
> (UUID PKs, PHI column coverage, index posture) were not re-derived and still stand.

**Posture:** Sandbox — no GCP (billing disabled ~2026-07-12; no deployment target, founder-only data) — per [OPEN_FINDINGS.md](../OPEN_FINDINGS.md) §Posture
**Code state:** `docs/prompt-library-and-doc-refresh-2026-08-01` @ `478b98b`; no migration added since `20260712_add_sessions_update_policy`
**Ledger read at:** `478b98b`

## Summary

| Severity | New | Already in ledger |
|---|---|---|
| Critical | 0 | 0 |
| High | 0 | 0 |
| Medium | 0 | 0 |
| Low | 1 | 2 |
| Info | 1 | — |
| Dormant (launch checklist) | 0 | 0 |

The widened check found **one** gap the ledger's UPDATE-only inventory could not have found, and
confirmed both existing instances. No live risk under the current posture.

## The policy × command matrix

Built from all 34 migrations, applying `CREATE POLICY` / `DROP POLICY` / `DROP TABLE` **in migration
order**. `ALL` means a single `FOR ALL` policy covers every command.

| Table | ALL | SELECT | INSERT | UPDATE | DELETE | FORCE |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `audit_logs` | – | x | x | **–** | x | yes |
| `biomarker_history` | – | x | x | **–** | x | yes |
| `biomarkers` | – | x | x | x | x | yes |
| `cost_analyses` | x | – | – | – | – | yes |
| `expense_actuals` | x | – | – | – | – | yes |
| `expense_projections` | x | – | – | – | – | yes |
| `goal_progress_history` | – | x | x | **–** | x | yes |
| `health_goals` | – | x | x | x | x | yes |
| `health_needs` | – | x | x | x | x | yes |
| `insurance_benefits` | – | x | x | x | x | yes |
| `insurance_plans` | – | x | x | x | x | yes |
| `lab_connections` | – | x | x | x | x | yes |
| `provider_patients` | – | x | x | x | x | yes |
| `revoked_access_tokens` | – | x | x | **–** | x | yes |
| `sessions` | – | x | x | x | x | yes |
| `system_config` | – | x | x | x | x | yes |
| `user_encryption_keys` | – | x | x | x | **–** | yes |
| `user_files` | – | x | x | x | x | yes |
| `users` | – | x | x | x | x | yes |

**19 tables, 19 FORCE'd, matching the 19 Prisma models** — the counts reconcile exactly.

## New findings

### F-1 — `user_encryption_keys` has no RLS DELETE policy under FORCE RLS — **Low**

- **Location:** `backend/prisma/migrations/20260107_add_rls_policies/migration.sql:134,138,142` (the three policies) · `backend/prisma/schema.prisma:114-129` (the model)
- **Observation:** The table is FORCE RLS and defines exactly `user_encryption_keys_select_own`,
  `_insert_own` and `_update_own`. There is **no DELETE policy**. On an RLS-enabled table a command
  with no matching policy is denied outright — the same structural fact that produced OF-22, OF-25
  and OF-26.
- **Why it is not currently exploitable:** no code path deletes from it. Searching `userEncryptionKey`
  across `backend/src` returns only `findFirst` and `create`
  (`backend/src/services/userEncryption.ts:55,76,99,129`). The one path that removes rows is the FK
  cascade from `users` (`schema.prisma:124`, `onDelete: Cascade`), and PostgreSQL performs
  referential actions with system privileges, bypassing RLS. Today the gap is latent, not live.
- **Why it still matters:** this table's own columns — `version`, `isActive`, `rotatedAt`
  (`schema.prisma:120-123`) — exist to support key rotation and retirement, which is exactly the work
  **OF-16** schedules ("**Done when**: KDF params stored per row/user; full re-encrypt; fallback
  removed"). The first implementation that retires a superseded key with an explicit delete under a
  user context will be denied by the engine under a NOBYPASSRLS role — and, per OF-22's precedent,
  will do so **invisibly in dev**, which connects as BYPASSRLS.
- **Impact under the current posture:** none. Nothing exercises it.
- **Fix:** decide the intent *before* the rotation work lands, exactly as OF-26 prescribes. Either add
  `user_encryption_keys_delete_own` (`FOR DELETE USING (user_id = current_user_id() OR
  is_admin_session())`), or record the absence as deliberate the way `audit_logs` is — key rows may
  well be intended to be append-only, retired via `isActive`/`rotatedAt` rather than deleted. Do not
  add the policy reflexively; `audit_logs` proves the absence is sometimes the point.
- **Evidence:**
  ```sql
  -- Source: backend/prisma/migrations/20260107_add_rls_policies/migration.sql:134-142
  CREATE POLICY user_encryption_keys_select_own ON user_encryption_keys
  CREATE POLICY user_encryption_keys_insert_own ON user_encryption_keys
  CREATE POLICY user_encryption_keys_update_own ON user_encryption_keys
  -- (no FOR DELETE policy in this or any later migration)
  ```
- **Ledger check:** searched `OPEN_FINDINGS.md` for `user_encryption_keys`, `encryption_keys` and
  `DELETE policy` — no match. OF-26's inventory was explicitly scoped to **UPDATE** gaps ("four live
  tables with SELECT/INSERT/DELETE policies and no UPDATE policy"), so a missing DELETE policy was
  outside what it looked for.

### F-2 — A migration-history policy inventory must be DROP-aware — **Info** (methodology)

- **Observation:** An inventory that simply accumulates `CREATE POLICY` across all 34 migrations
  reports **22** policied tables and **7** command gaps. The correct answer is **19** tables and
  **5** gaps. Three sources of error, all present in this repo:
  1. **`DROP TABLE`** — `dna_data`, `dna_variants` and `genetic_traits` still have `CREATE POLICY`
     statements in `20260107_add_rls_policies`, but the tables were dropped by
     `backend/prisma/migrations/20260423_drop_dna_genetics/migration.sql` (three
     `DROP TABLE IF EXISTS … CASCADE`). They surface as phantom rows carrying phantom UPDATE gaps.
  2. **`DROP POLICY` + recreate** — `provider_patients_update` and `audit_logs_insert` are dropped and
     immediately recreated with tighter clauses in
     `20260615_provider_consent_immutable_audit_insert_check`; `audit_logs_delete` likewise in
     `20260613_force_rls_and_audit_retention`. An order-insensitive scan resolves these arbitrarily.
  3. **`FOR ALL`** — `cost_analyses`, `expense_actuals` and `expense_projections` are each covered by
     one `FOR ALL` policy. A per-command scan reports them as missing all four commands.
- **Why it is worth recording:** the 2026-08-01 inventory reached the right answer, but nothing in the
  repo pins the method. The next person to run "the same inventory" can reproduce the phantom version
  and file four findings that do not exist. Prompt 01's verification step now names the three greps;
  this note names the three traps.
- **Ledger check:** methodology note, not a defect — not proposed for the ledger.

## Already-tracked (no new severity)

- **OF-25** — `revoked_access_tokens` has no RLS UPDATE policy but is written by `upsert` —
  **confirmed unchanged**. Policies at
  `backend/prisma/migrations/20260613_revoked_access_tokens/migration.sql:29-39` (select/insert/delete
  only); the `upsert` at `backend/src/services/authService.ts:378-382` runs under
  `withRLSContext(verifiedUserId, …)` with `update: {}` as its conflict branch. Matches the ledger.
- **OF-26** — maintenance jobs UPDATE tables with no UPDATE policy — **confirmed, with a new bounding
  observation.** The ledger names `biomarker_history` as UPDATEd by `tx.biomarkerHistory.updateMany`
  in the consolidation job. I checked whether the **request path** shares that exposure and it does
  not: `upsertBiomarkerReading` — the single merge primitive every write path funnels through — only
  ever calls `tx.biomarkerHistory.create(...)` (`backend/src/services/biomarkerSeries.ts:128,160`)
  and `tx.biomarker.update(...)` (`:135,177`), and `biomarkers` **does** have an UPDATE policy. So
  OF-26's blast radius is correctly scoped to the `workflow_dispatch` maintenance jobs; no ordinary
  API write can trigger it. This strengthens the ledger's "Why Low now" rather than changing it.
- **OF-22** — refresh rotation broken under enforced RLS (**closed** 2026-07-12) — **re-verified.**
  `sessions_update_own` exists with matching `USING` and `WITH CHECK`
  (`backend/prisma/migrations/20260712_add_sessions_update_policy/migration.sql`), and the lock it
  protects is the raw `SELECT … FOR UPDATE` on `sessions` at
  `backend/src/services/authService.ts:729-735`. Policy and lock still pair correctly.

## Checks passed

- [x] **Every row lock has a matching UPDATE policy.** Searching `FOR UPDATE` / `FOR SHARE` across
  `backend/src` (excluding tests) returns exactly one real lock —
  `backend/src/services/authService.ts:734` on `sessions`, which has `sessions_update_own`. The other
  three hits are prose in comments (`authService.ts:693,767`, `usageTracker.ts:190`).
- [x] **Every `upsert` conflict branch has an UPDATE policy, or is a tracked finding.** Three call
  sites exist: `providerRoutes.ts:268` → `provider_patients` (**has** UPDATE policy);
  `labSyncService.ts:156` → `lab_connections` (**has**); `authService.ts:378` →
  `revoked_access_tokens` (**missing** — OF-25, already tracked).
- [x] **`provider_patients` UPDATE policy survived its drop.**
  `20260615_provider_consent_immutable_audit_insert_check` drops and immediately recreates it with
  explicit `USING` **and** `WITH CHECK` on
  `provider_id = current_user_id() OR patient_id = current_user_id() OR is_admin_session()`.
- [x] **Column-level consent immutability is enforced where RLS cannot express it.** A `BEFORE UPDATE`
  trigger `provider_patients_guard_consent` (same migration) restores the four consent booleans from
  `OLD` whenever the writer is neither the patient nor an admin — the correct mechanism, since
  `WITH CHECK` can only see the NEW row.
- [x] **The consent trigger's `BEFORE UPDATE`-only scope is not an INSERT bypass.** The trigger does
  not fire on INSERT, and `canViewBiomarkers` / `canViewHealthNeeds` default to `true`
  (`schema.prisma:135,137`) — but the provider-initiated `upsert` writes only `status`,
  `relationshipType` and `notesEncrypted` in **both** its `create` and `update` branches
  (`providerRoutes.ts:268-286`), never the consent booleans; and `resolveProviderAccess` rejects any
  relationship whose `status !== 'ACTIVE'` **before** it reads a permission flag
  (`backend/src/services/providerAccess.ts:61-68`). A provider-created PENDING row is unreachable.
- [x] **Consent booleans are set explicitly at activation, not inherited from schema defaults.** The
  patient approval path destructures with its own defaults and always writes all three values
  (`backend/src/routes/patientRoutes.ts:187-192`, `:227-237`), so Prisma never receives `undefined`
  (which would mean "leave unchanged"). `canEditData` is deliberately not persisted — see the L37 note
  at `patientRoutes.ts:193-198`.
- [x] **`audit_logs` UPDATE absence is deliberate, not an omission** — audit rows are immutable by
  design; the ledger records this under OF-26. Its INSERT policy was additionally tightened from
  `WITH CHECK (true)` to three enumerated shapes in
  `20260615_provider_consent_immutable_audit_insert_check`.
- [x] **`FOR ALL` tables are fully covered** — `cost_analyses`, `expense_actuals` and
  `expense_projections` each carry one `FOR ALL` policy, which satisfies every command.

## Unverifiable

- **Runtime confirmation of F-1.** Like OF-25 and OF-26, the finding is structural — read from the
  migration DDL and from the absence of a delete call site. Proving the engine-level denial requires a
  live PostgreSQL session as the NOBYPASSRLS `omh_app` role, which the sandbox does not currently run
  (local development connects as BYPASSRLS). The `rls` and `e2e` CI jobs are where this would be
  pinned; see OF-26 "Done when (3)".

## Not applicable under current posture

- Cloud SQL instance-level controls (IAM database authentication, private IP, backup retention, CMEK)
  — the prod instance is suspended under disabled billing. Re-check on reactivation.
