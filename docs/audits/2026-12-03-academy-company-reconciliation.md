# Academy and company mapping reconciliation

Date: 2026-12-03
Project: `ndktfnkwghcvqpunsary`
Status: **READ-ONLY AUDIT / NO DATA CHANGES**

## Current verified counts

| Lifecycle | Profiles | Missing company | Missing role template | Missing assigned building |
|---|---:|---:|---:|---:|
| academy | 1,999 | 1,516 | 1,516 | 0 |
| city_staff | 37 | 37 | 0 | 0 |
| company | 17 | 0 | 0 | 17 |

- Training-cycle rows: 1,999; every cycle status is `enrolled`. No profile has yet been shown as training-complete or qualified by this evidence.
- Companies table: 50 rows. IDs 1–2 are explicitly named `(Demo seed)` (AppCraft Studio and WebNest Studio). IDs 3–50 are 48 non-demo company records. This does **not** establish which 37 are the canonical operating roster.
- The earlier provisional split of IDs 14–50 as the canonical 37 and IDs 1–13 as legacy/demo is withdrawn. It is contradicted by the current source and live row data: IDs 3–17 were created together by the 15-company portfolio seed and are named operating studios, not demo rows.
- Academy allocation: IDs 1–17 each have 9 Academy profiles (153 total); IDs 18–50 each have 10 (330 total). Total assigned Academy profiles = 483. Because the canonical 37-company mapping is not established, the number of those 483 assigned to canonical companies cannot currently be stated.
- 1,516 Academy profiles have neither `company_id` nor `role_template_id`. They do have an `assigned_building_slug`, so they are not missing building placement.
- The 37 city_staff profiles have no company assignment, which may be intentional for city-level staff.
- All 17 company-lifecycle profiles missing `assigned_building_slug` have a populated company `building_slug` and role-template `default_building_slug`, and the two values match exactly. This is a deterministic repair candidate, but no update has been executed.

## Target reconciliation issue

The roadmap target is 37 companies × 40 Academy seats = 1,480 assigned candidates, plus 520 reserve seats, total 2,000. The live database currently has 50 company rows, of which only two are explicitly marked demo and 48 are not. The current data and reviewed repository seed do not establish which 37 of the 48 non-demo rows form the intended canonical roster.

Therefore the earlier calculation that treated IDs 14–50 as canonical (366 assignments) and IDs 1–13 as legacy (117 assignments) is withdrawn. It must not be used for seat planning or reassignment.

Do not choose a 37-company subset by ID range, creation date, alphabetical order, building order, or role-template count. The official roster must identify stable company keys/slugs and the treatment of every other existing row.

## Safe repair candidate

For the 17 company lifecycle profiles, an update could set `assigned_building_slug = companies.building_slug` because each row's company building and role-template default building match. Before applying:
- capture the 17 original profile rows and exact prior values;
- confirm the 17 profile-to-agent and role-template joins are unique;
- test the update and rollback on a restored copy;
- verify affected row count is exactly 17 and no other lifecycle profiles change.

## Do not do

- Do not auto-assign the 1,516 unassigned Academy profiles to companies by row order or ID.
- Do not mark any enrolled cycle as training/completed/qualified.
- Do not delete, merge, or reclassify any of the 48 non-demo companies based on current ID assumptions.
- Do not alter the 37 city_staff profiles without a separate city-staff assignment specification.
- Do not transfer Academy candidates among companies until the authoritative 37-company mapping is confirmed.

## Next steps

1. Confirm a restorable Supabase backup and test restore.
2. Obtain/derive the authoritative 37-company registry and role-to-company seat allocation from repository source data or an owner-approved roster.
3. Reconcile all 50 existing company rows against stable company keys/slugs; explicitly classify the 13 rows outside the 37-company operating roster, if that is still the intended target.
4. Test the 17-row building repair and Academy allocation on an isolated restored copy.
5. Apply only after production-change approval and verify post-change counts.

## Repository registry cross-check

The current `main` branch migration `supabase/migrations/20261126001000_company_portfolio_seed.sql` seeds 15 named company portfolios by `building_slug`. The live rows IDs 3–17 have the same creation timestamp and align with this 15-company portfolio seed. The migration explicitly preserves the existing AppCraft and WebNest demo rows. A later live cohort, IDs 18–50, contains 33 additional company records.

This is evidence for the existence of 15 named portfolio companies plus 33 later companies; it is **not** proof that 37 of the 48 non-demo rows are the canonical roster. The seed migration does not declare a complete canonical 37-company registry, stable canonical keys, or a disposition for the 11-company difference.

Before changing Academy assignments, recover a signed-off canonical registry containing stable company key, display name, `building_slug`, role-template keys, target seats, and legacy/deprecated status. Match existing rows by stable key/slug and preserve existing IDs; never infer canonical membership from row order or ID range alone.

## Verification correction

A fresh read-only query on 2026-12-03 confirmed:
- 50 company rows and their names, slugs, and creation timestamps;
- IDs 1–2 explicitly carry the demo-seed names;
- IDs 3–17 share the 2026-11-26 creation timestamp and correspond to the 15-company portfolio seed;
- IDs 18–50 share the 2026-11-29 creation timestamp;
- 483 Academy profiles are assigned across all 50 rows (9 each on IDs 1–17; 10 each on IDs 18–50).

No database rows were modified. The canonical 37-company mapping remains an open blocker.


## Conflicting fleet-roster candidate — not authoritative

A candidate migration was found on branch `backup/pr39-fleet-capacity-order-fix-20261129`:

- Path: `supabase/migrations/20261129160000_academy_37_company_40_fleet.sql`
- Blob SHA: `e98d18a82360479884c4297365716b22bd7be9a9`
- It creates `company_fleet_roster` and sets `included = (company_id between 1 and 37)`; IDs 38+ are marked `out_of_scope_preserved`.
- It uses numeric ID ranges rather than a stable company key or approved slug roster. Its preflight and transition logic can deactivate memberships, return current company workers to Academy, archive 16 reserve identities, and reassign 1,480 Academy candidates.

This candidate is evidence that one historical workstream *proposed* IDs 1–37, not proof that those are the approved canonical companies. It also includes the two rows explicitly named AppCraft/WebNest demo seeds. It conflicts with the former IDs 14–50 assumption and with the live fact that 48 rows are not explicitly marked demo. Do not apply or use its ID range as the canonical registry.

The correct state is therefore: **50 live company rows; two explicitly demo-named rows; 48 other rows; a 37-company target; no signed-off stable-key mapping yet.** This mapping conflict is an active blocker, not a seat-allocation task that can safely be automated.


## Candidate branch CI evidence

The candidate Academy/fleet branch passed its Autopolis CI run `46284628709` on 2026-11-29. Its unit tests assert the 37 × 40 target, deterministic 1,480 company candidates + 520 reserve, and preservation of surplus identities/memberships. A static test checks SQL transaction and named DO-block delimiters; targeted lint and the production frontend build passed. This run did not execute the migration against PostgreSQL or validate the numeric ID 1–37 roster against a signed-off stable-key registry. Treat it as candidate logic test evidence only.


## Building-field repair candidate — stronger join verification

A fresh read-only join across `agent_lifecycle_profiles`, `agents`, `companies`, and `agent_role_templates` returned:
- 17 joined rows;
- 17 distinct profile IDs, 17 distinct agent IDs, 17 distinct company IDs, and 17 distinct role-template IDs;
- all 17 company `building_slug` values equal their linked role template's `default_building_slug`;
- all 17 have `assigned_building_slug IS NULL`.

The affected profile IDs are 73–89 and agent IDs are 74–90. The set includes company IDs 1–17 (including the two explicitly demo-named AppCraft/WebNest records and the 15 portfolio-seed companies). This repair is independent of choosing the canonical 37-company roster: it would fill a missing location field from two already-matching linked values, not change company assignment, lifecycle, role, or membership.

No update was executed. It still requires a backup/restore test, before/after snapshot, and explicit approval before any production write.


## ECC building roster vs company roster — critical distinction

Main-branch source `api/ecc-roster.js` defines `ECC_CITY_STAFF_COUNT = 37` and a fixed 37-slug *building* roster. It is not a 37-company registry: one of those slugs is `agent-academy`, which has no company row.

A fresh read-only comparison against production shows:
- `buildings`: 51 total; exactly 37 match the source ECC building roster; 14 are additional buildings.
- `companies`: 50 total; 36 rows map to the original 37 ECC buildings, while 14 map to the 14 additional buildings.
- The 36 original-building company rows include the two demo-named AppCraft/WebNest rows. Therefore the split is 34 non-demo companies on original ECC buildings + 14 non-demo companies on additional buildings = 48 non-demo company rows.
- The PR #39 candidate's numeric IDs 1–37 include 37 company rows, but only 29 map to the original ECC building roster; 8 map to additional buildings, and 2 are demo-named.

This rules out treating the 37-slug ECC building roster as the approved 37-company registry, and also rules out treating candidate IDs 1–37 as equivalent to that building roster. The two registries answer different questions (city building coverage vs company fleet target). No company rows were reassigned or changed.


## Company registry schema gap — live catalog check

The live `companies` table contains only `id`, `name`, `building_slug`, `industry`, `balance_coins`, `daily_token_budget`, `tokens_used_today`, `color`, and `created_at`. It has no explicit `company_key`, `is_canonical`, `is_demo`, `legacy_status`, or active/deprecated status column.

There are 50 rows and 50 distinct non-empty `building_slug` values today, but the only unique index on `companies` is the primary key on `id`; `building_slug` is not protected by a unique constraint. Current distinctness is data evidence, not an enforced stable-key contract.

`company_members` has only `id`, `company_id`, `agent_id`, `agent_name`, and `is_active`; it does not encode human-user ownership or a canonical-company marker.

Therefore the target 37-company roster cannot be represented reliably by current schema flags or by numeric ID ranges. A future approved registry should use an immutable unique `company_key` and explicit canonical/legacy/demo lifecycle status, with a signed-off mapping to current company IDs and building slugs. No such schema change or backfill was made.


## Roster evidence update — candidate IDs 1–37 now strongly corroborated

The live-state cross-check now matches the PR #39 fleet candidate's preflight exactly: 17 active company workers, 16 reserve seed identities, and 37 rows in IDs 1–37. The 17 active memberships are exactly one each on IDs 1–17. IDs 18–37 have zero active memberships and zero tasks; IDs 38–50 also have zero active memberships and zero tasks.

This changes the assessment from “numeric range candidate with weak support” to **strongest provisional candidate: IDs 1–37 included, IDs 38–50 (13 rows) preserved out-of-scope**. It aligns with the 37-company/13-preserved split in the candidate workstream and the live baseline counts.

It is still not approved or production-safe: the candidate uses numeric IDs, includes two demo-named but active companies, and has major workforce lifecycle effects. See `docs/audits/2026-12-03-company-roster-candidate-review.md` for the full 50-row mapping, evidence, and risks. No live rows were changed.
