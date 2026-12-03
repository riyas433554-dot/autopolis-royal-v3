# Recovered applied migration source manifest — 2026-12-03

## Provenance

- Source project ref: `ndktfnkwghcvqpunsary` (read-only extraction).
- Source table: `supabase_migrations.schema_migrations`.
- Source column: `statements[1]` for each exact applied version.
- Retrieval method: read-only SQL; SHA-256 calculated in PostgreSQL using `extensions.digest(convert_to(statement,'UTF8'),'sha256')`.
- Preservation: each extracted body was committed to the recovery branch and fetched back from GitHub. The fetched file content compared **exactly equal** to the extracted source string for all eight files.
- No production database, migration history, schema, or data was changed.
- All eight source rows had an empty rollback array. No original rollback bodies were stored.

## Recovered files

| Version | Migration name | File | Characters | UTF-8 bytes | SHA-256 | Exact round-trip |
|---|---|---|---:|---:|---|---|
| 20261129072558 | seed_500_agent_company_fleet | `supabase/migrations/20261129072558_seed_500_agent_company_fleet.sql` | 14,060 | 14,061 | `3eb7a8c4c5d57b6c1230bb6170eb619ec83ca5b6696d1a1ed16ee4e460d3ba16` | PASS |
| 20261129072831 | atomic_academy_claim | `supabase/migrations/20261129072831_atomic_academy_claim.sql` | 1,137 | 1,137 | `0a3cb4ee04d995cab7369d4bcb04a3f6bd1fbd42b69bf484bdf470be02040295` | PASS |
| 20261129072955 | agent_fleet_templates_and_capacity | `supabase/migrations/20261129072955_agent_fleet_templates_and_capacity.sql` | 12,409 | 12,409 | `605f3634dc94311810e051d999b3e4d45bea51382f578fdfd21b85f4bc1e9ad4` | PASS |
| 20261130113531 | company_artifact_bundle_read_rpc | `supabase/migrations/20261130113531_company_artifact_bundle_read_rpc.sql` | 814 | 814 | `70ad0ed1a5c2f602fd4295a8f3faa49cb6bb68041ee6a6a7a685aad2c71ac908` | PASS |
| 20261130113548 | github_media_worker_queue_and_private_buckets | `supabase/migrations/20261130113548_github_media_worker_queue_and_private_buckets.sql` | 13,954 | 13,954 | `e7d006395b7cae3de7dccc0eb167b9c50238d3844502c5227b1b27e2907fffec` | PASS |
| 20261130114146 | fix_composite_media_task_asset_selection | `supabase/migrations/20261130114146_fix_composite_media_task_asset_selection.sql` | 1,234 | 1,234 | `677a45260996db1e3fedd120814576e65b19b7611eed9b2e335ca4c0a3bfb1ec` | PASS |
| 20261201174039 | durable_video_render_pgmq_queue | `supabase/migrations/20261201174039_durable_video_render_pgmq_queue.sql` | 4,651 | 4,651 | `68b1c270c5e6f0d21d8b2762dcab436dbdb6658aa41ef109d632d5dd84d4e243` | PASS |
| 20261202133736 | enable_rls_all_public_tables | `supabase/migrations/20261202133736_enable_rls_all_public_tables.sql` | 302 | 302 | `8782a1f7cbc397f726a87a3aeab9e12e738a2634129d22c16b778468e2505a23` | PASS |

## Independent log corroboration

Historical PostgreSQL logs contain the original submitted SQL payloads for at least:
- `20261129072558_seed_500_agent_company_fleet`
- `20261130113548_github_media_worker_queue_and_private_buckets`
- `20261130114146_fix_composite_media_task_asset_selection`
- `20261201174039_durable_video_render_pgmq_queue`

The migration-history table is the primary extraction source for all eight; log excerpts are corroborating evidence, not a replacement for the stored source strings.

## Remaining verification

This recovers the exact applied SQL bodies, but does not yet prove a clean-room migration replay. Next:
1. compare each recovered body against differently versioned PR candidate files and record semantic diffs;
2. run the complete 31-file chain in a disposable PostgreSQL 17/Supabase-compatible environment;
3. verify expected tables, functions, grants, RLS flags, storage buckets, PGMQ queue and seed counts;
4. compare the disposable result to the live catalog without changing production.

Do not merge or apply this branch to production until the replay and catalog comparison pass. Keep it draft.


## Amendment — expanded source reconciliation (2026-12-03)

A full name-and-body comparison of all 23 migration files on `main` against the 31 applied rows in `supabase_migrations.schema_migrations` found five additional applied bodies that needed preservation, bringing the recovery set to **13 exact applied bodies**.

### Additional recovered files

| Version | Migration name | File | Characters | UTF-8 bytes | SHA-256 | Exact round-trip |
|---|---|---|---:|---:|---|---|
| 20261125183901 | autopolis_initial_schema_seed | `supabase/migrations/20261125183901_autopolis_initial_schema_seed.sql` | 18,405 | 19,367 | `332e9142909555842014db25f38533b94567bf51b5fc8d8cd8cf27e0bef004e5` | PASS |
| 20261127105442 | social_publish_jobs | `supabase/migrations/20261127105442_social_publish_jobs.sql` | 1,264 | 1,264 | `3bc3f17da4becc23c38e8db49982bf3c59e17632e34dcba5f144087e209e256d` | PASS |
| 20261202054641 | video_account_reference_binding | `supabase/migrations/20261202054641_video_account_reference_binding.sql` | 282 | 282 | `47785f3cefff2727e1f85c9a4707b05095daa330b2be3f6eb1a1c6d1775185f3` | PASS |
| 20261202055251 | persist_video_task_routing | `supabase/migrations/20261202055251_persist_video_task_routing.sql` | 316 | 316 | `b7a0e3e818922a64c2fe970dbdc5d7d5e0025e8e2e518be862406efc71884253` | PASS |
| 20261202063944 | expand_media_deliverable_types | `supabase/migrations/20261202063944_expand_media_deliverable_types.sql` | 455 | 455 | `2abf48124c9520f78ec76c2f0f82d8395a2c4b21cc74e0e74cd4fac02ea68603` | PASS |

### Main-branch source comparison

The 23 current `main` migration files classify as follows when compared by migration name and stored applied body:
- **17** applied migration bodies match their `main` files exactly.
- `external_video_render_jobs` matches except for one final newline in the `main` file.
- Three same-named `main` files are not byte-identical because comments/formatting differ, but their SQL operations are semantically equivalent. The exact applied bodies are restored separately above for byte-level provenance:
  - `video_account_reference_binding`: `main` file version `20261202000100`, applied version `20261202054641`.
  - `persist_video_task_routing`: `main` file version `20261202000200`, applied version `20261202055251`.
  - `expand_media_deliverable_types`: `main` file version `20261202000300`, applied version `20261202063944`.
- `social_publish_jobs` is applied but absent by that name from `main`; `youtube_publish_jobs` is a separate main-only migration name and is not present in the applied history.
- `fix_stale_agent_run_status` is also present on `main` but has no matching applied migration row.
- `autopolis_initial_schema_seed` is stored as an applied migration body; `supabase/schema.sql` differs only by one final newline. The exact applied body is now restored as a versioned migration file.

This means the applied history consists of 31 migrations: 17 exact main-file bodies, one newline-only equivalent, and 13 bodies restored in this recovery branch. Two main-only migration files are not part of the current applied chain and must not be silently added to the clean-room replay.

All 13 restored files were fetched back from GitHub and compared exactly to the stored production source strings. The initial eight-file table above remains valid; this amendment supersedes the earlier “eight total” scope statement.


## External seed prerequisites discovered during replay

The first disposable replay stopped at `first_company_launch_task`, which assigns agent ID 43. At that point the recorded migration chain had created only demo agent ID 1. Read-only production row timestamps and IDs identified data inserted outside the recorded migration history:

| Cohort | Created (UTC) | Agents | Profiles | Related records |
|---|---|---:|---:|---|
| ECC import | 2026-11-26 around 11:50 | 72 (2–73) | 72 (1–72) | 72 role templates (1–72), 72 `ecc_imported` events |
| Scratch company workers | 2026-11-27 around 10:55 | 17 (74–90) | 17 (73–89) | 17 company membership rows |
| Academy reserve | 2026-11-29 09:49:37.079945 | 1,516 (539–2,054) | 1,516 (538–2,053) | 1,516 bench memberships, enrolled cycles (484–1,999), reserve events (521–2,036) |

The 448 additional scratch Academy candidates (agent IDs 91–538) are created by the recorded `seed_500_agent_company_fleet` migration and are not duplicated in the external fixtures.

### Reconstruction quality and limitations

- ECC and 17-company cohorts are exact read-only row snapshots from production; ECC source provenance columns are retained.
- The original SQL/API command for the 1,516-agent Academy reserve cohort was not found in the repository, backup branch, retained database logs or prior conversation. A deterministic test-only generator was reconstructed from the live rows.
- The 1,516 live rows were checked for sequential agent/profile/cycle/event IDs, exact name/code pattern, 30-slot role/department rotation, and identical profile, membership, cycle and event fields. The generator reproduces those observed values.
- These fixtures are injected at their observed points in the disposable replay. They are not migrations and must never be run against production.

This means the 31 applied migration bodies alone are not a complete database build artifact. A successful replay will demonstrate reproducibility only when these external seed prerequisites are also supplied; it will not prove that the reconstructed 1,516-agent generator is the original command.
