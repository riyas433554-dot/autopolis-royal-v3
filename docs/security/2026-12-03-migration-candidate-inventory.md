# Applied migration source recovery — candidate PR inventory

Date: 2026-12-03
Repository: `riyas433554-dot/autopolis-royal-v3`
Project: `ndktfnkwghcvqpunsary`
Status: **INVESTIGATION / NO SQL APPLIED**

## Scope

Inspected changed-file inventories for PRs #38–#61, with patch review of migration files in PRs #38, #39, #40, #46, #49, #50, #55, #58, and #61. This is a bounded PR review, not an exhaustive scan of every repository ref or artifact.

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

## Important safety observations

1. The candidate fleet migrations are not interchangeable. One candidate assigns by company ID ordering and moves Academy candidates into companies; another candidate defines the 37-company roster as IDs 1–37 and can deactivate existing memberships/move company workers back to Academy. The current read-only company split is only provisional (IDs 14–50) and conflicts with those ID assumptions.
2. The media-worker queue migration path changed across PR revisions, including materially different storage caps, queue limits, egress controls, archive handling, and retention. Choosing a version based on its branch name or timestamp would be guesswork.
3. PR #38's lockdown patch does not match the current production catalog observations. It must not be used to repair migration history.
4. Migration version/name metadata from Supabase does not contain the SQL body. A similar function name, table, or feature in the live schema is not proof of the original SQL text.

## Recovery decision

No reviewed candidate is accepted as the original source of an applied migration. Do not copy one into `main`, create placeholder migrations, mark history as synchronized by guesswork, or replay any applied migration.

Remaining recovery avenues:
- inspect remaining repository PRs/refs beyond the bounded #38–#61 review;
- inspect GitHub Actions artifacts and historical workflow logs for migration bundles;
- inspect original local/Termux backups and archived deployment bundles;
- obtain any retained migration archive from the project owner if repository and CI evidence are exhausted.

For each recovered source, preserve original bytes, branch/commit or artifact provenance, and SHA-256. Compare the candidate's effects against the current schema and replay the full chain only in a disposable restored database.

## What changed

This document is evidence only. No production SQL, migration history, application data, `main`, Render service, secrets, or deployments were changed.
