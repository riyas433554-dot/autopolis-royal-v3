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
- Companies table: 50 rows. The current audit's provisional canonical split is IDs 14–50 (37 rows); IDs 1–13 are legacy/demo rows. This split must be checked against the authoritative company registry before any reassignment.
- Academy allocation: 483 profiles are assigned to companies. IDs 1–13 each have 9 Academy profiles (117 total); IDs 14–17 each have 9 (36 total); IDs 18–50 each have 10 (330 total). Thus 366 currently sit on the 37 newer company records and 117 sit on the 13 legacy/demo records.
- 1,516 Academy profiles have neither `company_id` nor `role_template_id`. They do have an `assigned_building_slug`, so they are not missing building placement.
- The 37 city_staff profiles have no company assignment, which may be intentional for city-level staff.
- All 17 company-lifecycle profiles missing `assigned_building_slug` have a populated company `building_slug` and role-template `default_building_slug`, and the two values match exactly. This is a deterministic repair candidate, but no update has been executed.

## Target reconciliation issue

The roadmap target is 37 companies × 40 Academy seats = 1,480 assigned candidates, plus 520 reserve seats, total 2,000. Current records do not map cleanly to that target because 117 of the 483 assigned Academy profiles belong to 13 legacy/demo company rows.

Two plausible interpretations exist:
1. Preserve those 117 as a separate legacy cohort, and fill 1,114 additional seats across the 37 canonical companies (current canonical assignment 366 → target 1,480), leaving 402 unassigned Academy profiles plus the legacy cohort.
2. Reclassify or transfer some/all of the 117 legacy cohort into the canonical 37-company allocation, but only if the authoritative registry and role fit support it.

Neither interpretation should be selected automatically. It changes company membership and may affect Academy capacity, ownership, and downstream task routing.

## Safe repair candidate

For the 17 company lifecycle profiles, an update could set `assigned_building_slug = companies.building_slug` because each row's company building and role-template default building match. Before applying:
- capture the 17 original profile rows and exact prior values;
- confirm the 17 profile-to-agent and role-template joins are unique;
- test the update and rollback on a restored copy;
- verify affected row count is exactly 17 and no other lifecycle profiles change.

## Do not do

- Do not auto-assign the 1,516 unassigned Academy profiles to companies by row order or ID.
- Do not mark any enrolled cycle as training/completed/qualified.
- Do not delete or merge the 13 legacy/demo companies.
- Do not alter the 37 city_staff profiles without a separate city-staff assignment specification.
- Do not move the 117 legacy-company Academy profiles until the authoritative company mapping is confirmed.

## Next steps

1. Confirm a restorable Supabase backup and test restore.
2. Obtain/derive the authoritative 37-company registry and role-to-company seat allocation from repository source data.
3. Resolve whether the 117 legacy-company profiles are legacy cohort, reserve, or candidates for canonical reassignment.
4. Test the 17-row building repair and Academy allocation on an isolated restored copy.
5. Apply only after production-change approval and verify post-change counts.

## Repository registry cross-check

The current `main` branch's migration `supabase/migrations/20261126001000_company_portfolio_seed.sql` seeds 15 named company portfolios by `building_slug` (including Vyom Construction and the animation, game, video, VFX, automation, social, archive, research and client-solutions studios). It explicitly preserves existing AppCraft and WebNest demo rows. This file is not a complete authoritative registry of 37 canonical companies.

Therefore the database-only split of company IDs 14–50 as the 37 canonical companies remains provisional. The migration provides a partial slug/name source, not proof that every ID 14–50 belongs to the canonical registry or that each Academy seat is allocated to the correct company. The separate draft PR #107 is not a safe source of truth for production IDs and must not be merged or used to mutate data without its own full review.

Before changing Academy assignments, recover a signed-off canonical registry containing stable company key, display name, building_slug, role-template keys, target seats, and legacy/deprecated status. Match existing rows by stable key/slug and preserve existing IDs; never infer canonical membership from row order or ID range alone.
