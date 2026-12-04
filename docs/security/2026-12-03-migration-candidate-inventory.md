# Applied migration source recovery — candidate PR inventory

Date: 2026-12-03
Repository: `riyas433554-dot/autopolis-royal-v3`
Project: `ndktfnkwghcvqpunsary`
Status: **INVESTIGATION / NO SQL APPLIED**

## Scope

Inspected changed-file inventories for PRs #38–#107 (70 PR numbers), with patch review of migration files in PRs #38, #39, #40, #46, #49, #50, #55, #58, and #61. The #62–#107 extension is a changed-file inventory scan; it is not a patch-level review of every migration candidate or an exhaustive scan of every repository ref, artifact, or local backup.

Supabase migration history records 31 applied versions. The `main` migration directory contains 23 SQL files. The eight applied migration filenames listed in the companion remediation plan are absent from `main`.

## Candidate matrix

| Applied migration record | Candidate evidence | Result |
|---|---|---|
| `20261129072558_seed_500_agent_company_fleet` | PR #38: `20261129130000_seed_500_agent_company_fleet.sql` | Same suffix, different version. Candidate only. Patch seeds buildings/companies and assigns Academy profiles by agent-ID ordering; not verified as applied source. |
| `20261129072831_atomic_academy_claim` | PR #38: `20261129140000_atomic_academy_claim.sql` | Same suffix, different version. Candidate only; no source provenance tying it to the applied version. |
| `20261129072955_agent_fleet_templates_and_capacity` | PR #38: `20261129000200_agent_fleet_templates_and_capacity.sql` | Same suffix, different version. Candidate only. Defines role templates, fleet memberships/config, reserve promotion and lifecycle sync trigger; not proven to be applied source. |
| `20261130113531_company_artifact_bundle_read_rpc` | PR #39: `20261129170000_company_artifact_bundle.sql`; PR #40: `20261129173000_company_artifact_files_read_for_media_worker.sql` | Related artifact-bundle/read functionality, but different names/versions. Not proven equivalent. |
| `20261130113548_github_media_worker_queue_and_private_buckets` | PR #39/#46/#49/#50: `20261129180000_github_media_worker_queue.sql` | Same candidate path was revised across PRs. PR #46 adds/changes private buckets and supported media actions; PR #49 changes bucket size, input caps, global queue/output budgets and egress reservations; PR #50 adds archive receipts and alters retention behavior. These are materially different revisions. No evidence identifies which revision, if any, matches the applied migration. |
| `20261130114146_fix_composite_media_task_asset_selection` | No exact changed-file path or authoritative equivalent identified in the reviewed PR inventories | Still unlocated. |
| `20261201174039_durable_video_render_pgmq_queue` | PR #61: `20261201170500_durable_video_render_pgmq_queue.sql` | Same suffix, different version. Candidate only. |
| `20261202133736_enable_rls_all_public_tables` | PR #38: `20261129150000_public_api_lockdown.sql` | Not equivalent to observed production state. Candidate creates restrictive deny policies and revokes broad client grants; current catalog showed zero policies and broad anon/authenticated table ACLs. Do not substitute. |

## Additional nearby migrations that are not replacements

- PR #55 adds `20261201000100_private_company_media_storage.sql` and `20261201000200_private_company_media_output.sql`, defining two separate private company-media buckets. They do not have the applied missing migration names or versions.
- PR #58 adds `20261201000100_split_meta_oauth_provider_allowlist.sql`; unrelated to the eight missing sources.
- PR #38 includes `20261128000100_video_resolution_profiles.sql` and `20261129000100_fix_atomic_claim_missing_task.sql`; their versions do not match any of the eight missing records.

## Extended PR inventory: #62–#107

A fresh changed-file inventory scan of PRs #62–#107 found no exact path matching any of the eight applied-but-missing migration filenames. Related migration files were found, but all use different versions/names:

| PR(s) | Migration path(s) found | Assessment |
|---|---|---|
| #62, #63 | `20261201170500_durable_video_render_pgmq_queue.sql` (also PR #61); #63 additionally contains older video/fleet/lockdown candidates | Repeated/differently versioned candidates; no exact applied source. |
| #68 | `20261202000100_video_account_reference_binding.sql` | Separate newer migration; not one of the eight missing versions. |
| #70 | `20261202000200_persist_video_task_routing.sql` | Separate newer migration; not one of the eight missing versions. |
| #77 | `20261202000300_expand_media_deliverable_types.sql` | Separate newer migration; not one of the eight missing versions. |
| #84, #87, #90–#104 | `20261126000000_autopolis_core_schema.sql`; `20261202000400_task_dependency_handoffs.sql` | Consolidated draft workstream repeated across PRs; neither path matches the eight missing versions. |
| #89 | `20261203000100_resource_reference_storage.sql` | Separate newer migration; not one of the eight missing versions. |
| #105–#107 | `20261203000100_academy_training_recovery.sql` (plus the shared core/task-handoff/resource-reference files) | Separate newer draft migration; not one of the eight missing versions. |

PRs #64–#67, #69, #71–#76, #78–#83, #85–#86, and #88 contained no migration file in their changed-file inventories. PRs #90–#104 largely repeat the same consolidated migration paths; they do not provide evidence of the missing original SQL bodies.

This extends the earlier #38–#61 inventory but does not close source recovery. The scan covered PR changed-file lists, not every branch ref, workflow artifact, Termux backup, or renamed blob. Do not interpret “not found in these PR inventories” as proof that the original SQL no longer exists anywhere.

## Important safety observations

1. The candidate fleet migrations are not interchangeable. One candidate assigns by company ID ordering and moves Academy candidates into companies; another candidate defines the 37-company roster as IDs 1–37 and can deactivate existing memberships/move company workers back to Academy. A fresh live read-only audit also found 50 company rows: IDs 1–2 are explicitly demo seeds, IDs 3–17 are the 15 named portfolio seed rows, and IDs 18–50 are 33 later rows. The prior assumption that IDs 1–13 were all legacy/demo is withdrawn. The canonical 37-company mapping is unresolved; never use ID ranges as canonical proof.
2. The media-worker queue migration path changed across PR revisions, including materially different storage caps, queue limits, egress controls, archive handling, and retention. Choosing a version based on its branch name or timestamp would be guesswork.
3. PR #38's lockdown patch does not match the current production catalog observations. It must not be used to repair migration history.
4. Migration version/name metadata from Supabase does not contain the SQL body. A similar function name, table, or feature in the live schema is not proof of the original SQL text.

## Recovery decision

No reviewed candidate is accepted as the original source of an applied migration. Do not copy one into `main`, create placeholder migrations, mark history as synchronized by guesswork, or replay any applied migration.

Remaining recovery avenues:
- inspect remaining repository refs/branches and commit trees for the exact path or renamed equivalent;
- inspect GitHub Actions artifacts and historical workflow logs for migration bundles;
- inspect original local/Termux backups and archived deployment bundles;
- obtain any retained migration archive from the project owner if repository and CI evidence are exhausted.

For each recovered source, preserve original bytes, branch/commit or artifact provenance, and SHA-256. Compare the candidate's effects against the current schema and replay the full chain only in a disposable restored database.

## What changed

This document is evidence only. No production SQL, migration history, application data, `main`, Render service, secrets, or deployments were changed.


## Targeted branch-tree and artifact check — 2026-12-03

Beyond PR changed-file inventories, recursive Git tree checks were run against 23 targeted repository refs covering Academy/fleet work, PR #38/#39 backups, migration-test backups, security/atomic integration snapshots, and the current Academy/integration branches. The eight exact applied-migration paths were not present in those checked trees. This is still a targeted scan, not every repository branch or unreachable commit.

Notable checked refs included:
- `backup/academy-37x40-20261129`
- `backup/pr38-before-next-work-20261129`
- `backup/pr38-security-hardening-20261129`
- `backup/pr39-academy-live-state-20261129`
- `backup/pr39-fleet-capacity-order-fix-20261129`
- `backup/pr39-github-media-worker-20261129`
- `backup/pr39-postgres-migration-test-20261129`
- `backup/pr39-private-schema-fix-20261129`
- `backup/pre-integration-academy-20261203`
- `backup/pre-integration-academy-gates-20261203`
- `backup/pre-atomic-fixes-20261203`
- `backup/pre-atomic-integration-20261203`
- `backup/pre-grand-library-integration-20261203`
- `backup/pre-handoff-validation-fix-20261203`
- `backup/pre-integration-handoff-router-20261203`
- `backup/pre-integration-studio-20261203`
- `backup/pre-sql-validation-repair-20261203`
- `draft/academy-graduation-gates`
- `draft/company-pipeline-dependencies`
- `feature/city-business-production-workflows-20261130`
- `feature/ecc-city-ecosystem-workflow`
- `feature/autopolis-atomic-integration-20261203`
- `feature/autopolis-grand-library-20261203`

The repository's first two Actions artifact pages were also checked for artifact names that indicate migration, schema, PostgreSQL, SQL, Academy, or fleet archives. No clearly named migration-source archive was identified. Artifact names are not proof of archive contents; binary artifact inspection remains open if a plausible archive/run is located.

A roster-related candidate was also examined directly: branch `backup/pr39-fleet-capacity-order-fix-20261129`, file `20261129160000_academy_37_company_40_fleet.sql`, blob SHA `e98d18a82360479884c4297365716b22bd7be9a9`. It assigns canonical inclusion by numeric IDs 1–37, not stable company keys, and has material lifecycle effects. It is not accepted as the approved roster or as an original applied migration source.


## Candidate fleet CI evidence — limits of validation

The candidate fleet branch commit `2fbf0749a0fb55716b20e5e776dede1b02f1824d` (branch `feat/academy-37x40-hard-training-20261129`) has a successful Autopolis CI run:
- Run ID: `46284628709`, run number 694.
- `npm test` passed; the log includes tests for a 37-company × 40-seat target, 1,480 company candidates + 520 reserve, preservation/archive behavior, and balanced SQL DO-block delimiters/transaction boundaries.
- The changed Academy fleet sources passed targeted ESLint and the production frontend build completed.
- The full-repository lint step still reported 102 findings (96 errors, 6 warnings); this workflow treated the known baseline-debt step as non-blocking.
- The workflow did **not** apply the migration to PostgreSQL, replay the migration chain, or prove that numeric IDs 1–37 are the approved company roster. No workflow artifact was attached to that run.

This is useful application/unit-test evidence for the candidate branch, not proof of migration equivalence or production DB safety. Keep the candidate unapproved until stable-key roster mapping and isolated PostgreSQL replay are completed.


## Additional targeted ref checks — 2026-12-03

Ten additional branch trees were inspected, including exact-media-scene-selection, media-exact-input-selection, media-exact-paths-final, media-deliverable-type-constraint, video-render-durable-pgmq-queue, durable-render-queue-main-integration, persist-video-task-routing, handoff-state-red, academy-independent-evaluator, and academy-cinematic-production. None contained any of the eight exact applied-migration paths. Their visible migration files were the same differently versioned candidates or unrelated later additions.

A GitHub path-history query for each of the eight exact missing filenames on `backup/pr39-postgres-migration-test-20261129` returned zero commits. This is an additional bounded history check on one candidate branch, not proof across all refs.

The total targeted tree review is now **33 branch refs** (some refs point to the same commit/tree). The remaining source recovery work should focus on uninspected refs/artifacts/local backups rather than repeatedly reviewing the same candidate migrations.


## Further media-branch checks — 2026-12-03

Ten more refs were checked: `backup/pr39-media-worker-security`, `backup/pr39-media-worker-tests`, `backup/pr39-media-worker-current`, `backup/pr39-media-queue-preflight-final`, `backup/pr39-media-preflight`, `backup/pr39-media-dispatch-final-docs`, `backup/media-tooling-private-bundle`, `backup/pr39-binary-assets-sandbox`, `feat/media-archive-transfer`, and `feat/media-worker-budget-guardrails`. None contained an exact missing applied-migration path. These refs showed 28–29 migration files, all differently versioned or unrelated.

Exact-path commit-history queries also returned zero commits for the relevant missing filenames on:
- the three fleet migration paths on `backup/pr39-fleet-capacity-order-fix`;
- the three artifact/media migration paths on `backup/pr39-github-media-worker`;
- the durable queue path on `feat/video-render-durable-pgmq-queue`;
- the RLS path on `backup/pr38-security-hardening`.

Together with the previous checks, the targeted recursive tree review now covers **43 branch refs** (some refs share a commit/tree). Exact path-history checks cover the 8 filenames on two selected candidate branches, plus the relevant per-domain branches above. The recovery search is still not exhaustive across all 181 branch names, historical deleted refs, GitHub artifact contents, and local archives.


## Full branch and artifact inventory closure — 2026-12-03

**Count correction:** earlier sections reported 23/33/43 targeted refs as the search expanded. Those were intermediate undercounts and are superseded by this final inventory check.

- The repository branch listing returned **183 branch refs**.
- Recursive Git tree checks now cover every branch ref. Duplicate branch names that point to the same commit SHA were deduplicated to the already-inspected tree; the remaining names were verified to resolve to those same commit trees.
- None of the 183 branch refs contains any of the eight exact applied-but-missing migration paths.
- PR changed-file inventories #38–#107 were separately scanned; no exact missing filename was found there either.
- Exact-path commit-history checks across the relevant fleet/media/durable-queue/RLS candidate refs returned zero commits for those filenames.

GitHub Actions artifact inventory:
- API reports **136 total artifacts** across the complete listing (page 1: 100, page 2: 36, page 3: empty).
- No artifact name matched `backup`, `bundle`, `dump`, `migration`, `postgres`, `schema`, `database`, `sql`, `supabase`, `academy`, or `fleet`.
- Artifact ZIP contents were not downloaded/inspected; a generic artifact name could still conceal relevant content, but no obvious migration archive is advertised by its name.

ChatGPT Library recovery search:
- Title-only searches for exact missing migration filenames returned zero results.
- Broader semantic searches returned unrelated Vyom design files and research documents, not SQL dumps or migration archives.
- This is not proof that no unindexed/local file exists.

**Remaining recovery avenues are now narrowed to:** inspect contents of any plausible generic Actions artifacts if one is identified by its workflow run, search unreachable/deleted Git objects or external backups, and inspect the user's local Termux/repository backup archives. Do not fabricate or substitute migration bodies. A clean-room replay remains blocked until authoritative source bodies or owner-approved equivalents with provenance are recovered.


### Artifact names inspected

The 136 artifact names are build/smoke artifacts: primarily `media-toolchain-smoke-*`, repository Docker build artifacts ending in `.dockerbuild`, `free-media-smoke-evidence`, and `autopolis-godot-playable-builds`. No named migration bundle, database dump, SQL export, or Supabase schema archive was present. The historical PostgreSQL migration-test workflow run `46284628709` had no attached artifact. No artifact ZIP was downloaded because none of the names indicated a plausible database/migration payload; if a specific run is identified later, its artifact contents can be checked.


## Exact applied-source recovery update — 2026-12-03

The earlier inventory's “eight missing filenames” was only the initial exact-path gap list. A full comparison of all 31 applied migration-history rows against all 23 current `main` migration files found a wider source-drift set:

- **13 exact applied SQL bodies** have been restored on draft recovery PR #111: ten were absent under their applied migration names (the eight previously identified files, the initial schema seed, and `social_publish_jobs`), while three same-named main files were formatting/comment revisions of the applied body. The original applied bodies were extracted from production `supabase_migrations.schema_migrations.statements[1]`, SHA-256 recorded, and preserved byte-for-byte.
- Across the 23 current main migration files, 17 applied bodies match exactly, `external_video_render_jobs` differs only by one final newline, three same-named files differ only in comments/formatting (SQL operations are semantically equivalent), and two files are main-only with no applied-history row.
- The exact applied bodies for `video_account_reference_binding`, `persist_video_task_routing`, and `expand_media_deliverable_types` are restored separately because the current main copies are not byte-identical (comments/formatting only).
- `autopolis_initial_schema_seed` is represented by `supabase/schema.sql` on main, but that file has one extra final newline; the exact applied body is restored separately.
- `social_publish_jobs` is applied but absent by that name on main. `youtube_publish_jobs` and `fix_stale_agent_run_status` are main-only files with no matching applied migration row and are excluded from the applied-chain replay.

Recovery PR #111: https://github.com/riyas433554-dot/autopolis-royal-v3/pull/111
- 13/13 recovered files passed exact source-to-GitHub round-trip comparison.
- Machine-readable ordered manifest: `supabase/recovery/applied-chain-manifest.json`.
- SHA-256 provenance: `docs/security/2026-12-03-recovered-migration-source-manifest.md`.
- A disposable PostgreSQL 17 replay harness is now running in CI. This update does not mean replay has passed yet.

No production SQL, schema, migration history or data was changed.


## External seed dependency uncovered by disposable replay — 2026-12-03

The first disposable replay stopped at `first_company_launch_task`, which assigns agent ID 43 even though the recorded migration chain had created only demo agent ID 1. Production timestamps and ID ranges show that the applied migration history is not a complete data-build history; three external seed cohorts existed between migrations:

- ECC import: 72 agents (IDs 2–73), profiles 1–72 and `ecc_imported` events, created around 2026-11-26 11:50 UTC. This is reproducible through the original pinned `affaan-m/ECC` source manifest/tarball, `buildInitialEccRoster`, and `import_ecc_agent_definitions(jsonb)` RPC.
- Scratch company workers: 17 agents (IDs 74–90), profiles 73–89 and 17 `company_members` rows, created around 2026-11-27 10:55 UTC. Exact rows are retained as a test-only snapshot.
- Academy reserve: 1,516 agents (IDs 539–2,054), profiles 538–2,053, bench memberships 539–2,054, enrolled cycles 484–1,999, and `academy_reserve_seeded` events 521–2,036, created 2026-11-29 09:49:37.079945 UTC. The original bulk SQL/API command was not found in the repository, backup branch, retained database logs or prior conversation. A deterministic test-only generator was reconstructed from live rows and verified against all 1,516 records (sequential IDs/names/codes, 30-slot role/department rotation, uniform profile/membership/cycle/event fields).
- The 448 additional scratch Academy candidates (IDs 91–538) are produced by the recorded `seed_500_agent_company_fleet` migration and are not duplicated in the fixture.

These test-only prerequisites are wired into draft recovery PR #111 at their observed insertion points. The replay must pass before Stage 1's migration/recovery milestone can be closed. No production rows were changed.


## Complete PR changed-file inventory pass — PRs #62–#107

A second bounded pass successfully enumerated changed filenames for every PR from **#62 through #107** (46 PRs). None of the eight exact missing applied migration filenames appeared.

Migration-bearing PRs in this range:
- #62 and #63: differently versioned durable video queue / older candidate fleet and security migrations.
- #68: `20261202000100_video_account_reference_binding.sql`.
- #70: `20261202000200_persist_video_task_routing.sql`.
- #77: `20261202000300_expand_media_deliverable_types.sql`.
- #84, #87, #90–#107: newer core schema and task-dependency handoff candidate; #89 additionally resource-reference storage; #105–#107 additionally Academy training recovery; #107 additionally resource-reference storage and Academy recovery.
- Other PRs in this range had no changed files under `supabase/migrations/`.

This closes the prior PR-inventory gap: changed-file inventories #38–#107 have now been checked in bounded ranges. It does **not** close historical source recovery: PR changed-file lists cannot prove that no deleted file or GitHub Actions artifact/local archive contains an exact original source. The eight exact migration bodies remain unrecovered; no differently versioned candidate has been promoted as an equivalent.


## Superseding correction — exact source recovery and replay status

This section supersedes earlier statements in this document that the eight applied migration bodies remain unrecovered. Those 8 initial gaps plus 5 additional byte-drifted/absent applied bodies have now been restored on draft PR #111 from the production migration-history SQL statements, with SHA-256 provenance and exact 13/13 GitHub round-trip verification.

The remaining issue is no longer locating those 13 SQL bodies. It is validating the **full disposable replay including external seed prerequisites**:
- The first corrected replay successfully applied all 31 recorded migration bodies and passed every assertion up to the task-count assertion.
- It failed because the assertion expected 49 tasks, but the applied chain plus its three recovered external seed cohorts produced the 18 migration-seeded tasks. The other 31 live tasks (IDs 21–52, with sequence gaps) are later operational records created after the migration seed baseline; they are not migration prerequisites.
- The assertion was corrected to verify the 18 migration-seeded task rows only. It does not claim to reconstruct all mutable operational task history.
- CI rerun **47268302032** is in progress on commit `5a96a7fb6f6786daa82097411c6d4def8bd8faa0`. Its result is not yet known.

The 183-branch recursive tree and 136-artifact inventory is now historical corroboration only; production migration-history extraction provided the authoritative source for the 13 recovered bodies. The migration source-recovery task is substantially resolved, while clean-room replay remains open until the corrected CI run passes every assertion.

No production changes were made.


### Additional replay dependency: fleet config state

The second replay reached the fleet-config assertion after all preceding row-count and catalog checks passed. It found that the applied `agent_fleet_templates_and_capacity` migration seeds `100 / 15 / 8`, while production's current row is `650 / 15 / 8` with `updated_at = 2026-11-29 07:29:57.840725+00`. The original update command is not present in the applied migration history.

A new **test-only state snapshot** `scripts/migration-replay/fixtures/seed-live-fleet-config.sql` was added to PR #111. It asserts the migration-created default is exactly 100/15/8, then changes only the disposable replay row to the observed production values and timestamp. The replay runner applies this snapshot immediately after the fleet-config migration. This is not represented as a recovered migration or original command.


### Corrected clean-room replay result — PASS

The updated PR #111 replay now passes end-to-end in disposable Supabase PostgreSQL 17.12:
- Push replay run **47268516106** — success.
- PR replay run **47268509097** — success.
- All 31 applied migration bodies replay in version order and all catalog/seed assertions pass.
- The task-count assertion checks the 18 tasks seeded by the applied migration chain, not 49 current operational tasks.
- A test-only fleet-config snapshot reproduces the observed live row 650/15/8 after the migration's 100/15/8 default. The original config-update command remains unrecovered; the snapshot is explicit and guarded.

This closes the **migration-source + clean-room replay** verification milestone. It does not close the API authorization, production RLS policy, stable company/user identity, or Academy qualification workstreams. No production changes were made.
