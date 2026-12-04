# Company roster candidate review — 2026-12-03

## Executive finding

The strongest available historical and live-state evidence now supports **company IDs 1–37 as the intended 37-company fleet candidate, with IDs 38–50 (13 rows) preserved as out-of-scope legacy records**.

This is materially stronger than the earlier ID 14–50 assumption, which is withdrawn. It is still a **candidate**, not an approved production registry: the historical migration uses numeric ID ranges, and the live schema has no immutable company key or canonical/legacy flags.

## Evidence cross-check

Candidate source:
- Branch: `backup/pr39-fleet-capacity-order-fix-20261129`
- File: `supabase/migrations/20261129160000_academy_37_company_40_fleet.sql`
- Blob SHA: `e98d18a82360479884c4297365716b22bd7be9a9`
- This is a later, unrun candidate migration, **not** one of the eight missing applied migration sources.

Its preflight requires:
- 17 active company workers;
- 16 reserve seed identities with codes `ACAD-RES-2026-1501` through `ACAD-RES-2026-1516`;
- 37 companies in IDs 1–37.

A fresh read-only query against the live production database returned exactly:
- 17 distinct active company workers and 17 active membership rows;
- 16 matching reserve seed agents;
- 37 company rows with IDs 1–37;
- 13 company rows with IDs 38–50.

The 17 active memberships are exactly one per company ID 1–17. Each of IDs 18–37 has zero active memberships and zero tasks. Each of IDs 38–50 also has zero active memberships and zero tasks. This matches the candidate migration's gap summary: IDs 1–17 have existing single-worker coverage; IDs 18–37 are the unstaffed target expansion; IDs 38–50 are preserved outside the 37-company fleet.

The lifecycle arithmetic also matches the candidate target:
- 1,999 current Academy profiles + 17 current company profiles = 2,016 company/Academy profiles.
- The candidate archives 16 surplus reserve identities, leaving 2,000 active company/Academy workforce profiles.
- 1,480 candidates are assigned to 37 companies × 40 seats; 520 remain Academy reserve.
- 37 city-staff profiles are outside this 2,000-person company/Academy target.

## Provisional included roster — IDs 1–37

| ID | Company | Building slug | Active members | Tasks |
|---:|---|---|---:|---:|
| 1 | AppCraft Studio (Demo seed) | `app-company` | 1 | 1 |
| 2 | WebNest Studio (Demo seed) | `website-company` | 1 | 1 |
| 3 | Documentary & Archive Studio | `archive-spire` | 1 | 1 |
| 4 | Royal Film & Movie Studio | `animation-movie` | 1 | 1 |
| 5 | Autopolis Cartoon Studio | `animation-cartoon` | 1 | 1 |
| 6 | Video & Content Studio 1 | `media-studio` | 1 | 4 |
| 7 | VFX & Editing Studio | `vfx-editing-co` | 1 | 2 |
| 8 | Client Solutions Studio | `clone-lab` | 1 | 2 |
| 9 | Tech Research Company | `tech-research-co` | 1 | 1 |
| 10 | Video & Content Studio 2 | `creator-hub` | 1 | 4 |
| 11 | Brand & Portfolio Studio | `portfolio-company` | 1 | 1 |
| 12 | Game Studio A | `innovation-garage` | 1 | 2 |
| 13 | Social & Ads Agency | `social-nexus` | 1 | 1 |
| 14 | Autopolis Anime Studio | `animation-anime` | 1 | 1 |
| 15 | Automation Solutions Co | `automation-company` | 1 | 1 |
| 16 | Vyom Construction | `vyom-construction` | 1 | 11 |
| 17 | Game Studio B | `game-studio-b` | 1 | 2 |
| 18 | Royal Palace HQ Company | `royal-palace-hq` | 0 | 0 |
| 19 | Autopolis Robotics Lab Company | `robotics-lab` | 0 | 0 |
| 20 | Grand Library Company | `grand-library` | 0 | 0 |
| 21 | Review Company Company | `review-company` | 0 | 0 |
| 22 | Game Center Company | `game-center` | 0 | 0 |
| 23 | Horizon Port Company | `horizon-port` | 0 | 0 |
| 24 | Autopolis Architecture Studio Company | `architecture-studio` | 0 | 0 |
| 25 | Autopolis Learning Academy Company | `education-academy` | 0 | 0 |
| 26 | Award Center Company | `award-center` | 0 | 0 |
| 27 | Autopolis Data Science Lab Company | `data-science` | 0 | 0 |
| 28 | Autopolis Music Production Company | `music-production` | 0 | 0 |
| 29 | Security Command Company | `security-command` | 0 | 0 |
| 30 | Autopolis Publishing House Company | `publishing-house` | 0 | 0 |
| 31 | Information Market Company | `commerce-exchange` | 0 | 0 |
| 32 | ECC Team Company | `ecc-team` | 0 | 0 |
| 33 | Royal Treasury / Token Bank Company | `royal-treasury-bank` | 0 | 0 |
| 34 | AI Research Lab Company | `ai-research-lab` | 0 | 0 |
| 35 | Autopolis Localization Studio Company | `localization-studio` | 0 | 0 |
| 36 | Autopolis Cloud Infrastructure Company | `cloud-infrastructure` | 0 | 0 |
| 37 | Observatory Company | `observatory` | 0 | 0 |

## Provisional preserved/out-of-scope roster — IDs 38–50

| ID | Company | Building slug | Active members | Tasks |
|---:|---|---|---:|---:|
| 38 | Royal Cinema Hall Company | `culture-theatre` | 0 | 0 |
| 39 | Autopolis Legal Operations Company | `legal-services` | 0 | 0 |
| 40 | Eco Gardens Tower Company | `eco-tower` | 0 | 0 |
| 41 | Health Clinic Company | `health-clinic` | 0 | 0 |
| 42 | Ethical Security Lab Company | `security-lab` | 0 | 0 |
| 43 | City Operations Tower Company | `operations-tower` | 0 | 0 |
| 44 | Autopolis Design Studio Company | `design-studio` | 0 | 0 |
| 45 | Transport Hub Company | `transport-hub` | 0 | 0 |
| 46 | Data Vault Company | `data-vault` | 0 | 0 |
| 47 | Autopolis Commerce Studio Company | `ecommerce-market` | 0 | 0 |
| 48 | Autopolis Finance Analytics Company | `finance-analytics` | 0 | 0 |
| 49 | Autopolis Customer Success Company | `customer-success` | 0 | 0 |
| 50 | Autopolis Product Lab Company | `product-lab` | 0 | 0 |

## Important contradictions and risks

1. **Demo-named rows are included.** IDs 1 and 2 are explicitly named “Demo seed”, but both have an active company member and a task. The candidate treats them as part of the 37. They may be operational starter companies rather than disposable demos; this needs owner confirmation.
2. **The ECC building roster is a different registry.** Main `api/ecc-roster.js` defines 37 city-staff building slugs, one of which is `agent-academy`. It is not a 37-company registry. Only 29 of candidate IDs 1–37 map to those original ECC building slugs; 8 map to additional buildings. Seven IDs in 38–50 map to original ECC building slugs. Therefore the company target must not be inferred from the building roster.
3. **IDs are not a stable key.** `companies` has no `company_key`, `is_canonical`, `is_demo`, or lifecycle status. Current `building_slug` values are distinct but have no unique constraint. The candidate's `id BETWEEN 1 AND 37` is brittle.
4. **The candidate migration has major lifecycle effects.** It deactivates the 17 current company memberships (without deleting them), returns those workers to Academy, archives the 16 reserve seed identities by setting lifecycle to inactive, assigns 1,480 Academy profiles across 37 companies, leaves 520 reserve, and changes fleet configuration/function behavior. It creates transition snapshots, but has not been proven by a clean PostgreSQL replay.
5. **This is not the source for the eight missing applied migrations.** It is a separate, later proposed fleet reconciliation. It must not be copied into production or treated as proof of the applied migration bodies.

## Current disposition

- Strongest provisional roster candidate: **IDs 1–37 included; IDs 38–50 preserved out-of-scope**.
- Stable-key mapping should use a reviewed immutable company key (candidate: building slug after adding a unique constraint or a dedicated `company_key`) and an explicit canonical/legacy/demo status.
- No production row, membership, lifecycle state, role, task, or fleet setting was changed.
- Before using this roster, the owner must confirm the two demo-named active companies are intended to remain in the canonical 37 and approve the 13 preserved rows. The candidate migration then needs a full PostgreSQL 17 clean-room replay, invariant checks, rollback rehearsal, and explicit production approval.


## Production non-application check

A fresh read-only catalog check found:
- `public.company_fleet_roster`: absent;
- `public.agent_fleet_transition_backup`: absent;
- `public.agent_fleet_config`: present.

The candidate migration version is not in the 31 applied migration records, and its two distinctive tables are absent. This confirms the PR #39 fleet candidate has **not** been applied to production. It remains a proposal only.


## Live fleet configuration gap

The live `agent_fleet_config` row currently has:
- `target_capacity = 650`
- `reserve_floor_percent = 15`
- `max_parallel_jobs = 8`

The candidate migration would change this to `target_capacity = 2000`, `reserve_floor_percent = 26`, `max_parallel_jobs = 8`, yielding a 1,480 company-candidate cap and 520 Academy reserve floor. Thus the intended 2,000-person fleet target is **not currently configured in production**. The candidate migration is not merely a roster label change; it changes capacity and reserve policy plus the membership synchronization function.

No configuration was changed.


## Additional function behavior changes in the candidate

The candidate migration also replaces `sync_agent_fleet_membership()`:
- Live function currently counts every `pool_status='active'` membership when calculating the cap for both `city_staff` and `company` lifecycle profiles.
- Candidate function keeps city staff active separately and counts only company lifecycle profiles toward the 1,480 company-active cap.

The candidate also adds `promote_academy_agent_level(integer)`, which is absent from production today. It requires a passed practical cycle, score at least 80, fewer than 10 mistakes, a non-empty submission, and evaluation evidence before promotion to the next Academy level.

These are behavior changes, not just roster metadata. The candidate should be decomposed into separately reviewed work:
1. stable company registry and 37/13 classification;
2. capacity/reserve policy;
3. existing-worker transition and reserve archival;
4. Academy practical-promotion gate;
5. fleet membership trigger semantics.

Each part needs independent PostgreSQL 17 tests and rollback checks. Do not apply the whole candidate migration as one unreviewed block.
