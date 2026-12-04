# External seed fixtures for the applied migration replay

These files are **test-only fixtures** for data that existed in production between recorded migrations. They are not migrations and must never be run against production.

The 31 recorded migration bodies do not, by themselves, reconstruct the production database. Read-only production inspection found three external seed cohorts:

| Cohort | Production time (UTC) | Agents | Profiles | Other rows |
|---|---:|---:|---:|---|
| ECC import | 2026-11-26 around 11:50 | 72 (IDs 2–73) | 72 (IDs 1–72) | 72 `ecc_imported` lifecycle events; the later fleet-template migration creates 72 ECC role templates (IDs 1–72) |
| Company workers | 2026-11-27 around 10:55 | 17 (IDs 74–90) | 17 (IDs 73–89) | 17 `company_members` rows (IDs 1–17) |
| Fleet config snapshot | 2026-11-29 07:29:57.840725 | — | — | Observed live `agent_fleet_config` row: 650 capacity / 15% reserve / 8 parallel jobs; applied migration seeds 100 / 15 / 8. Original update command not recovered; test-only state snapshot in `seed-live-fleet-config.sql`. |
| Academy reserve | 2026-11-29 09:49:37.079945 | 1,516 (IDs 539–2,054) | 1,516 (IDs 538–2,053) | 1,516 bench memberships, 1,516 enrolled cycles (IDs 484–1,999), 1,516 `academy_reserve_seeded` events (IDs 521–2,036) |

## Fixture provenance

- `../seed-ecc-import.mjs`: replays the original pinned ECC import flow using `data/ecc-agent-manifest.json`, the exact source commit/tarball, `buildInitialEccRoster`, and the recorded `import_ecc_agent_definitions(jsonb)` RPC. It runs after `agent_execution_runtime`, before the migration that creates the first task assigned to agent ID 43. The later `agent_fleet_templates_and_capacity` migration creates the 72 ECC role templates from the retained source provenance.
- `seed-company-workers.sql`: exact row snapshot of the 17 pre-existing scratch company workers, lifecycle profiles and company memberships. It is injected after `social_publish_jobs`, before `external_video_render_jobs` and the 500-seat fleet migration.
- `seed-academy-reserve-1516.sql`: reconstructed deterministic generator, **not the original seed command**. The original SQL/API command was not found in the repository, backup branch, retained database logs or prior conversation. The live rows prove a 1,516-agent cohort with sequential IDs/codes/names, 30 repeating role/department slots, one Academy profile, one bench membership, one enrolled practical-foundation cycle and one reserve-seeded event per agent. All repeated fields and ID relationships were checked across all 1,516 rows before generating this fixture.

The 448 scratch Academy candidates created by the applied `seed_500_agent_company_fleet` migration are not duplicated here. The 35 ECC Academy trainees are part of the ECC snapshot; the migration then creates the 448 additional scratch candidates.

## Replay insertion points

1. After `20261126000500_agent_execution_runtime.sql`: apply ECC import snapshot.
2. After `20261127105442_social_publish_jobs.sql`: apply 17 company-worker snapshot.
3. After `20261129072955_agent_fleet_templates_and_capacity.sql`: apply the observed live fleet-config snapshot (migration default 100/15/8 → observed 650/15/8), then the 1,516 Academy reserve generator.

The replay workflow verifies source hashes, applies the exact 31 recorded migration bodies in version order, inserts these external fixtures only into its disposable PostgreSQL service, and then asserts the resulting production-observed counts/catalog invariants.

**Interpretation:** a successful replay demonstrates that the recorded migrations plus these recovered external seed prerequisites reproduce the observed database structure and row counts. It does not prove that the migration history alone is a complete database build artifact, nor does it prove the reconstructed 1,516-agent generator is the original command.


## Fleet config provenance limitation

The applied migration source explicitly seeds `agent_fleet_config` to 100 / 15 / 8. The current production row is 650 / 15 / 8 with `updated_at = 2026-11-29 07:29:57.840725+00`. The original update command is not preserved in the repository or applied-migration history. The new fixture is therefore a **test-only state snapshot**, not a recovered migration or original command. It asserts the migration default before changing the disposable database and asserts the exact observed live row afterwards.
