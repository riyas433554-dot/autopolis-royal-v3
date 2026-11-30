# Academy and company fleet review — 2026-11-29

## Locked target
- Company workforce: 1,480 = 37 companies × 40.
- Each company: 10 production workers + 30 specialist/leadership/review roles.
- Academy reserve: 520 agents, daily practicals and evidence-based level advancement.
- Existing company workers return to Academy first. Old memberships, tasks, artifacts and audit history remain.
- 37 city staff are separate from the 2,000 company+Academy workforce.

## Database baseline (read-only)
- agents: 2,054 records.
- 1,999 Academy profiles + 17 company workers + 37 city staff. One city-staff profile is assigned to the Academy building; one legacy DEMO-001 agent has no lifecycle profile and is preserved outside this workforce count.
- Fleet memberships: 54 active (17 company + 37 city staff), 2,000 bench.
- companies: 50 records. IDs 1–37 are canonical; IDs 38–50 are extra legacy records, preserved.
- IDs 1–17 each had one active member. IDs 18–37 had no active members and no tasks.
- 17 company workers + 1,999 Academy profiles = 2,016 company/Academy identities. To keep exactly 2,000 active workforce identities without deleting records, the reconciliation archives 16 newly seeded reserves (ACAD-RES-2026-1501 through ACAD-RES-2026-1516) as inactive and retains their history.

## Academy training scheduler status

The practical training workflow `.github/workflows/academy-training-worker.yml` is present on the PR branch only; it is absent from the current `main` branch. GitHub's scheduled workflows run from the default branch, so **the five-minute schedule is not active in production yet**. This PR has not been merged, and no training run was manually dispatched. The current live lifecycle endpoint has not been changed by this branch.

The branch workflow requests up to four parallel practicals per run. That is not enough evidence that all 2,000 Academy/company identities have completed training; each candidate needs its own successful practical/evaluation record. Activating the scheduler against the current live lifecycle code before the readiness-gated migration/API is approved could hire into companies that have not passed review, so it remains branch-only.

## Company-by-company review
“Done” means a private draft result exists, not that build, render, test, publication or client delivery was verified.

| ID | Company | Evidence | Review result / missing capability |
|---:|---|---|---|
| 1 | AppCraft Studio | 1 member; 1 error, no final deliverable | App source workspace, build/test executor and draft recovery. |
| 2 | WebNest Studio | 1 member; 1 error, no final deliverable | Website workspace, preview/build tests and source handoff. |
| 3 | Documentary & Archive Studio | 1 private draft | Source validation, rights clearance and production evidence. |
| 4 | Royal Film & Movie Studio | 1 private pitch draft | Screenplay/asset/film pipeline and production evidence. |
| 5 | Autopolis Cartoon Studio | Lease-expired task | Recover saved draft; storyboard/render execution. |
| 6 | Video & Content Studio 1 | 1 private launch draft | Actual render/QC and publishing evidence. |
| 7 | VFX & Editing Studio | 1 error, no final deliverable | Verified Blender/CGI/edit execution and artifact recovery. |
| 8 | Client Solutions Studio | 2 private drafts | CRM schema was reconstructed after source lookup failed; no migration or real CRM records. |
| 9 | Tech Research Company | 1 private brief | Current source citations and prototype validation. |
| 10 | Video & Content Studio 2 | Lease-expired task | Recover draft; short-form render/QC. |
| 11 | Brand & Portfolio Studio | 1 private identity draft | Production website/assets/accessibility verification. |
| 12 | Game Studio A | Timeout | Godot import/build/run and gameplay tests. |
| 13 | Social & Ads Agency | 1 private campaign draft | Actual ad assets, rights checks and publishing evidence. |
| 14 | Autopolis Anime Studio | 1 private IP bible | Storyboard, character assets, animation and QC. |
| 15 | Automation Solutions Co | 1 private workflow draft | Real integrations, secret boundaries and execution tests. |
| 16 | Vyom Construction | 2 private drafts | Task #1 has company_id 16 but building_slug archive-spire (company 3); reconcile before routing. No estimate/engineering verification. |
| 17 | Game Studio B | 1 private starter package | Scene assembly and Godot import/build/run. |
| 18 | Royal Palace HQ Company | 0 members/tasks | Council/operations backlog, permission boundaries, acceptance tests. |
| 19 | Autopolis Robotics Lab | 0 members/tasks | Simulation/embedded sandbox and hardware-free tests. |
| 20 | Grand Library Company | 0 members/tasks | Catalog/archive backlog, source validation and access controls. |
| 21 | Review Company | 0 members/tasks | Blind-review rubric, independence and calibration tests. |
| 22 | Game Center Company | 0 members/tasks | Playtest pipeline, rating integrity and moderation. |
| 23 | Horizon Port Company | 0 members/tasks | Route/cargo simulation, data contracts and operations backlog. |
| 24 | Autopolis Architecture Studio | 0 members/tasks | CAD/BIM/Blender execution and geometry checks. |
| 25 | Autopolis Learning Academy Company | 0 members/tasks | Lesson production, curriculum QA and learning-product backlog. |
| 26 | Award Center Company | 0 members/tasks | Nomination/review rules, fraud checks and show-production backlog. |
| 27 | Autopolis Data Science Lab | 0 members/tasks | Reproducible data sandbox, provenance and pipeline tests. |
| 28 | Autopolis Music Production Company | 0 members/tasks | Audio generation/edit/mix worker, licensing and QC. |
| 29 | Security Command Company | 0 members/tasks | Defensive permissions, incident runbooks and audit. |
| 30 | Autopolis Publishing House | 0 members/tasks | Editorial workflow, fact-checking and rights clearance. |
| 31 | Information Market Company | 0 members/tasks | Data provenance, marketplace integrity and payment boundaries. |
| 32 | ECC Team Company | 0 members/tasks | Source-pinned onboarding, interview rubrics and placements. |
| 33 | Royal Treasury / Token Bank Company | 0 members/tasks | Accounting ledger, reconciliation tests and financial action controls. |
| 34 | AI Research Lab Company | 0 members/tasks | Reproducible model evaluation, safety tests and provider capacity. |
| 35 | Autopolis Localization Studio | 0 members/tasks | Locale fixtures, translation QA and internationalization. |
| 36 | Autopolis Cloud Infrastructure Company | 0 members/tasks | Infrastructure sandbox, deployment gates and reliability tests. |
| 37 | Observatory Company | 0 members/tasks | Data-source/forecast validation and provenance. |

## Implementation status and gates
- Branch migration defines the canonical 37-company roster, 40-seat cap, company review gate, exact 1,480 candidate mapping, 520 reserve, backup snapshots and inactive archival of 16 excess seed records.
- Hiring stays blocked while a company review is reviewed_with_gaps. It can become ready only after tooling, backlog and acceptance evidence are fixed and verified.
- Existing workers transition to Academy first; company_members history is deactivated, not deleted. Snapshot backup is written before transition.
- Academy practicals rotate six lesson focuses per cycle. Level 0 foundation; levels 1–2 intermediate; 3–5 advanced; 6+ expert. Passing candidates without a ready company advance a level and receive a new enrolled cycle.
- This is prompted practical training and lifecycle progression, not model-weight training or reinforcement learning. Model weights do not change.
- Production migration has not been applied. No live company hire, merge or deployment is claimed.

## Owner review and activation UI
- Added the owner-only `/company-review` dashboard for the canonical 37 companies. It shows active roster counts and task/done/error counts, captures gap/remediation lists, and requires all four readiness checks plus reviewer/evidence references before marking a company ready.
- Company readiness does not auto-hire. It only unlocks hiring for candidates with passed practical submission/evaluation evidence.
- Manual roster activation now calls an atomic database RPC that checks lifecycle company assignment, company readiness, 40 seats per company and the global 1,480 active company cap while updating fleet membership state.
- Roster removal is a deactivation/archive, not a delete. Adding an inactive candidate no longer publishes a false public “new hire” announcement.
