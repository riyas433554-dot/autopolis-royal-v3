# Fleet migration candidate review — corrected evidence, 2026-12-03

Status: **READ-ONLY FINDING / CANDIDATE NOT APPLIED**

## Source inspected

- Repository: `riyas433554-dot/autopolis-royal-v3`
- Candidate branch: `backup/pr39-fleet-capacity-order-fix-20261129`
- Candidate file: `supabase/migrations/20261129160000_academy_37_company_40_fleet.sql`
- Git blob SHA: `e98d18a82360479884c4297365716b22bd7be9a9`
- This is a later, unrun candidate migration, not one of the 31 applied migration bodies.

## Corrected company roster evidence

The earlier provisional interpretation that IDs 14–50 were canonical and IDs 1–13 legacy/demo was incorrect and is withdrawn.

Fresh read-only production inspection confirms:
- 50 company rows total.
- IDs 1–37 are the strongest supported candidate for the 37-company operating fleet.
- IDs 38–50 are 13 additional rows with zero active memberships and zero tasks; preserve them out-of-scope rather than deleting them.
- IDs 1–17 each have exactly one active company member; IDs 18–37 have no active members/tasks.
- IDs 38–50 also have no active members/tasks.
- The 17 company lifecycle profiles and company_members rows map to company IDs 1–17.
- The candidate migration's preflight matches the live state: 17 active company workers, 16 reserve seed identities, and 37 candidate companies.

The candidate's IDs 1–37 rule is therefore **strongly corroborated as a provisional roster**, not merely an arbitrary numeric guess. However, the database has no immutable unique company key or explicit canonical/legacy flags, and the candidate includes IDs 1 and 2, which are named “Demo seed” but have active workers and tasks. Those two rows need owner confirmation before the roster can be treated as approved.

See `docs/audits/2026-12-03-company-roster-candidate-review.md` for the full 50-row mapping and evidence.

## Candidate behavior and risks

The candidate seeds `company_fleet_roster` with:
- `included = (company_id BETWEEN 1 AND 37)`
- 40 target agents per included company (10 production + 30 specialists)
- IDs 38–50 marked `out_of_scope_preserved`

Its transactional reconciliation also:
- expects exactly 17 active company workers and 16 reserve identities;
- snapshots agent/profile/membership state into a backup table;
- deactivates the 17 current active company memberships and moves those workers back to Academy before reconciliation;
- archives the 16 reserve seed identities by setting lifecycle inactive;
- assigns 1,480 Academy profiles across 37 companies, leaving 520 reserve;
- changes fleet capacity/reserve policy and membership synchronization semantics.

These are substantial data/lifecycle effects, not a harmless schema-only migration.

## Decision

**Do not apply the candidate as-is.** The roster mapping is now strongly supported, but the migration still relies on numeric IDs, includes two demo-named active companies, and performs broad lifecycle transitions. Before any production use:

1. Confirm IDs 1–37 (including AppCraft and WebNest) are the intended 37 operating companies and IDs 38–50 are to be preserved outside the fleet.
2. Introduce or approve an immutable unique `company_key` and explicit canonical/legacy/demo status; map by stable keys/slugs rather than numeric ID ranges.
3. Reconcile the candidate's preflight against a restored production copy.
4. Simulate every worker, profile, membership, reserve and capacity transition; verify the rollback snapshot restores exact prior state.
5. Run the full PostgreSQL 17 replay and all Academy/fleet invariants.
6. Obtain explicit production-change approval.

No production rows, migration history, repository `main`, or Render service were changed while making this finding.
