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
