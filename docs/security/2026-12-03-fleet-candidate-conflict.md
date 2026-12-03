# Fleet migration candidate conflict — 2026-12-03

Status: **READ-ONLY FINDING / NOT APPLIED**

## Source inspected

- Repository: `riyas433554-dot/autopolis-royal-v3`
- Candidate branch: `backup/pr39-fleet-capacity-order-fix-20261129`
- Candidate file: `supabase/migrations/20261129160000_academy_37_company_40_fleet.sql`
- Git blob SHA: `e98d18a82360479884c4297365716b22bd7be9a9`
- This is a candidate file with a different migration version/name from the currently applied migration history. It is not confirmed as the original applied SQL.

## Material conflict with the current read-only audit

The candidate seeds `company_fleet_roster` with:

- `included = (company_id BETWEEN 1 AND 37)`
- 40 target agents for every included company (10 production + 30 specialists)
- every other company ID is marked outside the target roster.

The current read-only reconciliation found 50 company rows and provisionally identified IDs 14–50 as the 37 newer/canonical company rows, with IDs 1–13 as legacy/demo rows. That split is not yet authoritative, but it directly conflicts with the candidate's ID 1–37 rule. If this candidate were treated as authoritative, it would include the 13 rows currently believed to be legacy/demo and exclude IDs 38–50.

The candidate also contains a transactional fleet reconciliation that:
- expects exactly 17 active company workers and 16 seeded reserve identities;
- snapshots agent/profile/membership state into a backup table;
- deactivates existing active company memberships and moves existing company workers back to Academy before later reconciliation;
- defines 37 companies × 40 seats, with readiness gates before hiring/activation.

These are substantial data/lifecycle effects, not a harmless schema-only migration.

## Decision

**Do not copy, replay, or use this candidate to repair production.** Its ID mapping and baseline assumptions are inconsistent with the latest read-only audit, and its exact relationship to the applied migration `20261129072955_agent_fleet_templates_and_capacity` or other applied fleet migrations is unproven.

Before any fleet reconciliation:
1. Recover the exact original applied migration SQL and provenance.
2. Establish a signed-off canonical company registry using stable keys/slugs, not numeric ID ranges.
3. Reconcile the candidate's preflight assumptions against a restored database copy.
4. Simulate every row transition and rollback on that copy; compare before/after identities, memberships, lifecycle states, and company targets.
5. Obtain explicit approval before any production data or migration change.

No production data, migration history, repository `main`, or Render service was changed while making this finding.
