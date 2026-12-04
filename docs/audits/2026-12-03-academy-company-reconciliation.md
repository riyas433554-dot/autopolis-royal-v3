# Academy and company mapping reconciliation

Date: 2026-12-03  
Project: `ndktfnkwghcvqpunsary`  
Status: **READ-ONLY AUDIT / NO DATA CHANGES**

## Verified current counts

| Lifecycle | Profiles | Missing company | Missing role template | Missing assigned building |
|---|---:|---:|---:|---:|
| academy | 1,999 | 1,516 | 1,516 | 0 |
| city_staff | 37 | 37 | 0 | 0 |
| company | 17 | 0 | 0 | 17 |

- Total lifecycle profiles: 2,053; total agent rows: 2,054 (one initial demo agent has no lifecycle profile).
- Training-cycle rows: 1,999; every cycle is `enrolled`. No profile has evidence of completed training or qualification.
- Companies table: 50 rows.
- Buildings table: 51 rows.
- Academy assignment: 483 profiles have a company assignment; 1,516 are unassigned but have `assigned_building_slug = 'agent-academy'`.
- The 37 `city_staff` profiles have no company assignment, which is consistent with city-level staff.
- The 17 company lifecycle profiles have no `assigned_building_slug`; all 17 have a company `building_slug` that exactly matches their linked role template's `default_building_slug`.

## Corrected provisional 37-company roster evidence

The earlier assumption that IDs 14–50 were canonical and IDs 1–13 were legacy/demo is **withdrawn**.

The strongest available candidate is now **company IDs 1–37 included, IDs 38–50 (13 rows) preserved out-of-scope**. This is strongly corroborated by both the PR #39 candidate migration and a fresh live-state read-only cross-check:

- 17 active company workers and 17 active `company_members` rows;
- exactly one active member each on company IDs 1–17;
- IDs 18–37 have zero active memberships and zero tasks;
- IDs 38–50 have zero active memberships and zero tasks;
- 16 reserve identities with codes `ACAD-RES-2026-1501` through `ACAD-RES-2026-1516`;
- 37 candidate company rows in IDs 1–37.

The first 37 rows therefore align with the candidate's intended fleet. IDs 1 and 2 are named “AppCraft Studio (Demo seed)” and “WebNest Studio (Demo seed)”, but both have an active member and a task. They must not be deleted or treated as disposable demo rows without owner confirmation.

### Current Academy allocation against that candidate

| Group | Academy profiles assigned |
|---|---:|
| Candidate company IDs 1–17 | 153 (9 each) |
| Candidate company IDs 18–37 | 200 (10 each) |
| **Candidate IDs 1–37 total** | **353** |
| Preserved IDs 38–50 | 130 (10 each) |
| **All company rows** | **483** |
| Unassigned Academy reserve | 1,516 |
| **Total Academy** | **1,999** |

The target remains 37 companies × 40 seats = 1,480 candidates plus 520 reserve. The candidate migration would archive 16 of the 1,516 reserve identities, leaving 520 reserve and 1,480 assigned candidates. This target has not been applied.

See `docs/audits/2026-12-03-company-roster-candidate-review.md` for the complete 50-row name/slug/member/task mapping.

## Important distinction: ECC building roster is not the company roster

Main `api/ecc-roster.js` defines 37 city-staff building slugs, including `agent-academy`. It is a building coverage roster, not a 37-company registry.

Fresh live comparison:
- 51 buildings total; 37 match the original ECC building roster and 14 are additional.
- 50 companies total; 36 map to original ECC buildings, while 14 map to additional buildings.
- Candidate company IDs 1–37 include 29 companies on original ECC buildings, 8 on additional buildings, and the two demo-named active companies.

Do not infer the company fleet from the ECC building list.

## Deterministic 17-row building repair candidate

A fresh read-only join across `agent_lifecycle_profiles`, `agents`, `companies`, and `agent_role_templates` returned:
- exactly 17 rows;
- 17 distinct profile IDs, agent IDs, company IDs, and role-template IDs;
- all 17 profile `assigned_building_slug` values are null;
- all 17 company `building_slug` values equal their linked role template's `default_building_slug`.

The affected profile IDs are 73–89 and agent IDs 74–90; the set maps to company IDs 1–17. This repair is independent of the final canonical roster decision: it would fill a missing location field from two already-matching linked values, without changing company assignment, lifecycle, role, or membership.

No update was executed. Before any production write:
1. capture the 17 original profile rows and exact prior values;
2. confirm the joins remain unique;
3. test update and rollback on a restored copy;
4. verify affected row count is exactly 17 and no other lifecycle profile changes.

## Schema and candidate-migration risks

The live `companies` table has no immutable `company_key`, `is_canonical`, `is_demo`, or legacy/deprecated status. Current `building_slug` values are distinct, but no unique constraint enforces that. `company_members` also has no human-user ownership mapping.

The PR #39 candidate migration:
- uses numeric ID range 1–37 rather than a stable company key;
- deactivates the 17 current company memberships and returns those workers to Academy before reconciliation;
- archives 16 reserve identities;
- assigns 1,480 Academy profiles across 37 companies and leaves 520 reserve;
- changes fleet capacity from live 650 / 15% / 8 to 2,000 / 26% / 8;
- changes fleet membership synchronization semantics and adds a practical-promotion gate.

Its distinctive tables are absent from production and its migration version is not in the 31 applied migration records. It remains unapplied.

## Do not do

- Do not delete, merge, or reclassify IDs 38–50; preserve all 13 rows.
- Do not remove IDs 1–2 merely because their names contain “Demo seed”; they have active members/tasks.
- Do not assign the 1,516 reserve profiles by ID order or role-template count.
- Do not mark any enrolled cycle as completed or qualified.
- Do not alter the 37 city_staff profiles without a separate city-staff specification.
- Do not apply the PR #39 candidate as-is or change fleet configuration without a tested rollback and explicit approval.

## Next steps

1. Obtain owner confirmation that IDs 1–37 are the operating 37-company fleet, including AppCraft and WebNest, and IDs 38–50 remain preserved outside it.
2. Add an immutable unique `company_key` and explicit canonical/legacy/demo status through a separately reviewed migration; map existing rows by stable keys/slugs, not ID ranges.
3. Test the 17-row building repair independently on a restored copy.
4. Decompose the candidate into separately tested registry, capacity, worker-transition, reserve-archive, and Academy-promotion changes.
5. Require PostgreSQL 17 replay, invariant checks, rollback rehearsal, and explicit production approval before any live change.

No production rows, memberships, lifecycle states, role templates, tasks, or fleet settings were modified.
