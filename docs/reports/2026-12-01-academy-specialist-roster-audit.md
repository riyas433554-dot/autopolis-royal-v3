# Academy Specialist Roster Audit — 2026-12-01

## Scope and method

Read-only inspection of the production Supabase project. Queries joined `agent_lifecycle_profiles`, `agents`, `agent_role_templates`, `companies`, and `buildings`. No inserts, updates, deletes, RPCs, migrations, worker jobs, or assignment changes were performed.

Scope for the specialist-track review: Academy profiles whose intended `assigned_building_slug` is one of the ten existing production buildings listed below. This is not a full audit of all 1,999 Academy candidates.

## Lifecycle inventory

| Lifecycle status | Profiles |
|---|---:|
| Academy | 1,999 |
| City staff | 37 |
| Company | 17 |
| **Total profiles** | **2,053** |

The `agents` table contains 2,054 agents. One agent in `app-company` has no lifecycle profile. This is outside the ten-track specialist scope and should be reconciled before any global lifecycle automation.

## Ten-track specialist roster

| Existing building / company | Academy candidates | Local role profiles | ECC profiles | Company/building slug match |
|---|---:|---:|---:|---|
| Animation 1 — Anime (`animation-anime`) | 9 | 9 | 0 | Yes |
| Animation 2 — Cartoon (`animation-cartoon`) | 9 | 9 | 0 | Yes |
| Animation 3 — Movies (`animation-movie`) | 9 | 1 | 8 | Yes |
| Video Content 1 (`media-studio`) | 9 | 9 | 0 | Yes |
| Video Content 2 (`creator-hub`) | 9 | 9 | 0 | Yes |
| Publishing Center (`social-nexus`) | 9 | 9 | 0 | Yes |
| VFX / CGI / Editing (`vfx-editing-co`) | 9 | 9 | 0 | Yes |
| Design Studio (`design-studio`) | 10 | 10 | 0 | Yes |
| Music Production (`music-production`) | 10 | 10 | 0 | Yes |
| Documentary & Archive (`archive-spire`) | 9 | 0 | 9 | Yes |
| **Total** | **92** | **75** | **17** | **10 / 10** |

All 92 target profiles have a role-template reference and a company reference. Each referenced company's `building_slug` matches the profile's intended `assigned_building_slug`. The Academy agents' live `agents.building_slug` remains `agent-academy`; the target company slug is a training destination/context, not a live company reassignment.

## Specialist role coverage

The 75 local profiles use these role families:

- Automation Specialist
- Delivery & Operations Coordinator
- Documentation & Knowledge Curator
- Performance Optimizer
- Planning & Scheduling Specialist
- Production Specialist
- Quality & Test Engineer
- Research & Brief Analyst
- Security & Compliance Reviewer
- Solution Architect

Most selected companies have nine of these role families. Design Studio and Music Production have ten and include Research & Brief Analyst. Movie Studio has only one local profile (Delivery & Operations Coordinator); the other eight are ECC-sourced roles. Documentary & Archive has no local role profiles in this snapshot; all nine candidates are ECC-sourced.

## Review decisions

1. The 75 local profiles can be mapped conservatively by the combination of exact building slug, exact department, and one of the ten known specialist-role prefixes.
2. The 17 ECC profiles must remain `needs_review`. In particular, do not treat the eight movie-studio ECC roles or nine archive ECC roles as cinematic specialists merely because their intended company slug points there.
3. Do not start training from this report. It is a mapping/readiness audit, not a training authorization.
4. Do not move any candidate's live building assignment. Existing Academy profiles already keep the agents physically in `agent-academy`.
5. The one `app-company` agent without a lifecycle profile is a separate roster-reconciliation item.

## Security finding

Supabase's table inventory reported RLS disabled on 22 public tables, including `public.agents`, `public.buildings`, `public.companies`, and `public.company_members`. This is a serious exposure risk for anon/authenticated access. Do not blanket-enable RLS: doing so without policies can block legitimate application access. Treat policy design and remediation as a separate security workstream.

## Implementation status

- Track catalog and pure mapping/audit logic added on `feat/academy-roster-audit`.
- Read-only script added at `scripts/academy-roster-audit.js`; it requires `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the execution environment and performs SELECT-only queries.
- Focused tests: 7/7 pass locally and in GitHub Actions.
- Full repository CI/build verification is still running; do not call the task fully green until those jobs complete.
- Production DB, Render, `main`, hiring, assignments, and publishing remain untouched.
