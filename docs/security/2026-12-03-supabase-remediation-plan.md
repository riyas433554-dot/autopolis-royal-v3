# Supabase production security remediation plan

Date: 2026-12-03
Project: `ndktfnkwghcvqpunsary`
Status: **DRAFT / NOT APPLIED**

## Guardrails

- This document is a review artifact, not an executable migration.
- Do not run SQL against production until a restorable backup/PITR point is verified, an isolated test database is available, app access paths are mapped, and the owner explicitly approves the production change.
- Do not add blanket `USING (true)` policies. RLS policies must encode actual ownership/tenant boundaries.
- Preserve service-role access and existing data. No table drops, row deletes, truncation, or broad revocation of application DML in this remediation.

## Verified findings

- Supabase Security Advisor reports 32 public tables with RLS enabled and no policies. Direct catalog check confirms: 32 public tables, all 32 RLS-enabled, zero policies, zero RLS-disabled tables.
- Security Advisor reports leaked-password protection disabled.
- Effective privilege checks showed `anon` and `authenticated` have table-level TRUNCATE on 25 public tables. Catalog ACLs show direct grants on those tables, not merely inherited PUBLIC grants.
- Those 25 table ACLs also include REFERENCES and TRIGGER. PostgreSQL 17 default ACLs for both `postgres` and `supabase_admin` in `public` grant broad table privileges to `anon`, `authenticated`, and `service_role`; future tables created by either role may inherit the overgrant.
- All 30 public sequences also grant sequence access to both `anon` and `authenticated`. Do not revoke sequence USAGE/SELECT/UPDATE blindly: serial/identity inserts may depend on them. Review only after mapping insert paths and table policies.
- `anon` and `authenticated` have USAGE on the public schema but not CREATE. No public views were found in the catalog check.
- Read-only SELECT probes returned no rows on five sampled tables (`agents`, `companies`, `connected_accounts`, `tasks`, `resources`). This is consistent with RLS enabled/no policies, but is not a full endpoint or app-functionality test.
- No evidence here proves an externally exploitable arbitrary SQL/TRUNCATE endpoint. Treat this as a serious privilege-hardening issue, not a confirmed breach.

## Migration-source drift

- Supabase records migration version `20261202133736` named `enable_rls_all_public_tables` as applied.
- The corresponding file `supabase/migrations/20261202133736_enable_rls_all_public_tables.sql` is not present on repository `main` (GitHub returned 404), and the current `main` migration tree does not contain that filename.
- Do not recreate, reapply, or mark this migration as synchronized by guessing its contents. Recover the exact applied SQL from the original branch/commit or an authoritative migration artifact, review it, then reconcile repository and database history without replaying it.

## Remediation sequence

1. Verify a recent successful database backup and an available restore point in the Supabase dashboard. Record timestamp and retention window.
2. Restore that backup into an isolated project or disposable database; prove the restore is usable.
3. Map every browser/client and server-side Supabase access path. Identify whether the frontend uses anon/authenticated and which backend paths use service_role.
4. On the isolated copy, revoke only non-application DDL privileges (`TRUNCATE`, `TRIGGER`, `REFERENCES`, and PostgreSQL 17 `MAINTAIN`) from `anon` and `authenticated` on existing public tables. Apply matching default-privilege revokes for both table-creating roles (`postgres`, `supabase_admin`) so future tables do not reintroduce these grants.
5. Run regression tests against the isolated copy. Verify normal application CRUD via the intended authenticated/service-role paths and verify anon/authenticated cannot TRUNCATE or create triggers/foreign keys.
6. Design per-table RLS policies from actual user identity, ownership, company membership, and server boundaries. Do not invent ownership columns: current `companies`, `agents`, `tasks`, `messages`, and `connected_accounts` tables do not expose an obvious `auth.uid()` owner column in the inspected schema. These may need backend-only access or explicit membership joins.
7. Keep sequence privileges until insert-path tests prove they can be narrowed safely.
8. Enable leaked-password protection in Auth settings after checking login/signup compatibility.
9. Only after owner approval, schedule production application with rollback SQL and immediate post-change checks.

## Proposed SQL (test copy only; do not apply to production yet)

```sql
-- Existing public tables: remove DDL/destructive privileges only.
REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN
ON ALL TABLES IN SCHEMA public
FROM anon, authenticated;

-- Prevent the same overgrant on future tables created by either role.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON TABLES
  FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN ON TABLES
  FROM anon, authenticated;
```

Before applying, validate that the connected database role can alter default privileges for both owners and that PostgreSQL accepts the `MAINTAIN` privilege syntax. Capture pre-change table ACLs and default ACLs for rollback. If tests show a legitimate workflow depends on one of these privileges, stop and investigate rather than regranting broadly.

## Rollback outline

- Restore the exact pre-change table ACLs and default ACLs captured from `pg_class.relacl` and `pg_default_acl`; do not use a blanket `GRANT ALL`.
- If any policy migration is later added, rollback must drop only policies created by that migration and restore prior grants.
- A database restore is the final recovery route, not a substitute for tested rollback SQL.

## Remaining blockers

- Backup and PITR restore point not yet verified by available connector.
- Isolated restore/test database not available in current project (no Supabase dev branches found in prior audit).
- App access-path audit and per-table policy design not complete.
- Auth leaked-password setting requires dashboard-level verification/change.

## Full migration inventory reconciliation — 2026-12-03 follow-up

A fresh read-only `list_migrations` call returned **31 applied migration records**. The repository `main` migration directory contains **23 SQL files**. The following eight applied migration versions have no matching file on `main` (GitHub Contents API returned 404 for each exact path):

| Applied version | Recorded migration name | Expected source path |
|---|---|---|
| `20261129072558` | `seed_500_agent_company_fleet` | `supabase/migrations/20261129072558_seed_500_agent_company_fleet.sql` |
| `20261129072831` | `atomic_academy_claim` | `supabase/migrations/20261129072831_atomic_academy_claim.sql` |
| `20261129072955` | `agent_fleet_templates_and_capacity` | `supabase/migrations/20261129072955_agent_fleet_templates_and_capacity.sql` |
| `20261130113531` | `company_artifact_bundle_read_rpc` | `supabase/migrations/20261130113531_company_artifact_bundle_read_rpc.sql` |
| `20261130113548` | `github_media_worker_queue_and_private_buckets` | `supabase/migrations/20261130113548_github_media_worker_queue_and_private_buckets.sql` |
| `20261130114146` | `fix_composite_media_task_asset_selection` | `supabase/migrations/20261130114146_fix_composite_media_task_asset_selection.sql` |
| `20261201174039` | `durable_video_render_pgmq_queue` | `supabase/migrations/20261201174039_durable_video_render_pgmq_queue.sql` |
| `20261202133736` | `enable_rls_all_public_tables` | `supabase/migrations/20261202133736_enable_rls_all_public_tables.sql` |

The other 23 migration versions in the Supabase history align with the 23 SQL files counted on `main`. This is a source-control reconstruction gap, not proof of database corruption or a breach. Supabase migration history exposes version/name metadata here, not the original SQL body.

### Recovery status and strict rule

- Exact-path lookups for the eight files on `main` returned 404.
- Related but differently versioned migration files exist in draft PR #39 (`20261129160000_academy_37_company_40_fleet.sql`, `20261129170000_company_artifact_bundle.sql`, `20261129180000_github_media_worker_queue.sql`) and draft PR #61 (`20261201170500_durable_video_render_pgmq_queue.sql`). Their patches are useful comparison candidates, but the filenames/versions do not match the eight applied records and they are not proven byte-identical or semantically identical replacements.
- Exact-path lookups on several likely Academy/media/video branches did not recover the eight applied filenames. A branch name existing is not proof that it contains the migration.
- Recovery is **still open**. Do not write replacement SQL from migration names, infer behavior from live schema, create placeholder migrations, or replay any of these versions.
- Next recovery sources, in order: inspect all relevant PR changed-file lists and commit patches; inspect historical branches/backup refs for the exact path or a renamed equivalent; inspect CI artifacts or original local migration bundles; ask the project owner for any retained migration archive if repository evidence is exhausted.
- For every recovered file, preserve the original bytes and provenance (branch/commit/artifact URL and SHA-256), compare its effects with the current database schema, and only then reconcile source control. Never run an already-applied migration against production.
- A clean-room rebuild remains blocked until all eight original SQL bodies (or an authoritative equivalent with provenance) are recovered and a disposable database can replay the full migration chain successfully.


### Candidate-source map from draft PRs (not yet reconciled)

Further PR changed-file and patch inspection found these candidate artifacts:

| Applied migration name | Related draft PR artifact | Assessment |
|---|---|---|
| `seed_500_agent_company_fleet` | PR #38: `20261129130000_seed_500_agent_company_fleet.sql` | Same name suffix, different version; candidate only |
| `atomic_academy_claim` | PR #38: `20261129140000_atomic_academy_claim.sql` | Same name suffix, different version; candidate only |
| `agent_fleet_templates_and_capacity` | PR #38: `20261129000200_agent_fleet_templates_and_capacity.sql` | Same name suffix, different version; candidate only |
| `company_artifact_bundle_read_rpc` | PR #39: `20261129170000_company_artifact_bundle.sql`; PR #40: `20261129173000_company_artifact_files_read_for_media_worker.sql` | Related artifact-bundle/read path, different names and versions; not proven equivalent |
| `github_media_worker_queue_and_private_buckets` | PR #39: `20261129180000_github_media_worker_queue.sql` | Related queue/private storage implementation, different name/version; candidate only |
| `fix_composite_media_task_asset_selection` | No exact or authoritative equivalent identified yet | Recovery open |
| `durable_video_render_pgmq_queue` | PR #61: `20261201170500_durable_video_render_pgmq_queue.sql` | Same name suffix, different version; candidate only |
| `enable_rls_all_public_tables` | PR #38: `20261129150000_public_api_lockdown.sql` | **Not equivalent**: that patch creates restrictive deny policies and revokes client grants; current production catalog reports zero policies and broad anon/authenticated table ACLs. Do not substitute it. |

PR #38's three same-suffix fleet SQL patches are useful leads, but timestamp and content provenance still need confirmation against the applied migration source. PR #39/#40/#61 contain related implementation work, not exact matches for the corresponding applied migration records. No candidate has been copied into `main` or replayed. The original SQL for the composite media asset-selection fix and the RLS-enable migration remains unlocated.



## Privilege inventory refinement — 2026-12-03

A fresh read-only PostgreSQL catalog query enumerated the exact 25 public tables on which both `anon` and `authenticated` have all seven checked table privileges: `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, and `TRIGGER`.

Tables:
`activity`, `agent_lifecycle_events`, `agent_lifecycle_profiles`, `agent_training_cycles`, `agents`, `awards`, `bookmarks`, `buildings`, `client_leads`, `comments`, `companies`, `company_members`, `connected_accounts`, `conversations`, `deals`, `dispatch_inbox`, `messages`, `notifications`, `posts`, `profiles`, `resources`, `reviews`, `scheduled_posts`, `tasks`, `treasury_txns`.

The other 7 of 32 public tables did not show those seven privileges in this effective-privilege query. The 25-table result applies to both roles, not just `anon`.

A separate read-only `pg_default_acl` expansion confirmed that both `postgres` and `supabase_admin` default table ACLs grant each of `anon` and `authenticated`: `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, `TRIGGER`, and PostgreSQL 17 `MAINTAIN` (all with `is_grantable=false`). The same default ACLs also grant those privileges to `service_role`; do not revoke service-role privileges as part of client hardening.

These checks are still catalog privilege evidence, not a live exploit test. No privileges were changed. The proposed isolated-copy revocation must be checked against every actual insert/update/delete path before production approval.


## Disposable PostgreSQL 17 fixture validation

A separate draft PR, [#109](https://github.com/riyas433554-dot/autopolis-royal-v3/pull/109), adds a PostgreSQL 17 GitHub Actions fixture for the proposed narrow ACL revokes and the independent 17-row Academy building-field repair.

- Branch commit: `8af2627dd9247e0fb704ac8eb2e5db094e89cb2e`
- CI run: `47169398969` — completed successfully.
- TDD RED assertions confirmed the synthetic baseline was vulnerable (anon had TRUNCATE; 17 company profiles lacked assigned building values).
- GREEN assertions passed after the proposed SQL, verifying existing and future table ACLs, preserved DML/service_role privileges, exact 17-row update count, one-to-one joins, building equality, and no changes to other profile fields/control rows.

This is synthetic-fixture evidence only. It does not exercise the live Supabase schema, real API/RPC callers, production data, original missing migration bodies, or full migration-chain replay. It does not authorize production changes. Keep the production ACL and Academy updates blocked until a verified restore is available, exact callers are tested, rollback state is captured, and explicit approval is given.
