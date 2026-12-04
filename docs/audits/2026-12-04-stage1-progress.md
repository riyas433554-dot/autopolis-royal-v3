# Stage 1 progress — 2026-12-04

**Verified progress: 40% (up from the 20% baseline).**

This percentage measures completed Stage 1 verification and remediation-foundation milestones. It does **not** mean production security changes have been applied or that Stage 1 is complete.

## Closed milestones

### 1. Applied migration source recovery and clean-room replay

- Restored 13 missing/drifted applied SQL bodies from the production `supabase_migrations.schema_migrations.statements[1]` source.
- Recorded source provenance, byte/character counts and SHA-256 values; all 13 GitHub round-trips matched exactly.
- Replayed all 31 applied migration bodies in recorded order against disposable Supabase PostgreSQL 17.12.
- Full schema/catalog/seed assertions passed on PR #111 runs **47268516106** and **47268509097**.
- External ECC, company-worker, Academy reserve and observed fleet-config state prerequisites are explicit test-only fixtures, not production migrations.

Evidence: [PR #111](https://github.com/riyas433554-dot/autopolis-royal-v3/pull/111).

### 2. Narrow ACL hardening validated on the reconstructed 32-table schema

- RED confirmed the reconstructed baseline had restricted TRUNCATE/TRIGGER/REFERENCES/MAINTAIN grants for anon/authenticated.
- GREEN passed on PR #114 run **47270067805**.
- Existing and future table checks verified restricted grants are removed while existing DML, service_role ACLs, sequence ACLs, RLS state and zero-policy state remain unchanged.
- Future tables created as both postgres and supabase_admin retain SELECT/INSERT/UPDATE/DELETE without inheriting the restricted privileges.

Evidence: [PR #114](https://github.com/riyas433554-dot/autopolis-royal-v3/pull/114). A separate synthetic fixture also passed on [PR #109](https://github.com/riyas433554-dot/autopolis-royal-v3/pull/109).

### 3. API authentication foundations tested

- Frontend same-origin `/api/*` requests now have a tested branch that forwards the Supabase session token while preserving explicit owner/renderer headers and guest mode.
- PR #110 Build Verify run **47170607835** passed, including unit tests and production build.
- Server-side `api/auth-guard.js` validates bearer tokens using Supabase Auth `getUser(token)`; it does not trust decoded JWT claims.
- RED/GREEN focused tests passed **7/7** on PR #113 run **47269588117**; Build Verify **47269595619** also passed.

Evidence: [PR #110](https://github.com/riyas433554-dot/autopolis-royal-v3/pull/110) and [PR #113](https://github.com/riyas433554-dot/autopolis-royal-v3/pull/113).

**Boundary:** the auth helper is not yet integrated into route handlers. No route-level authentication/ownership enforcement is claimed as complete.

### 4. Academy 37×40 candidate and safety corrections validated in isolation

- Exact unrun PR #39 candidate was tested against the reconstructed production-observed schema in disposable PostgreSQL 17.12.
- 37×40 = 1,480 company candidates, 520 reserve, 16 archived reserve identities, 17 preserved/deactivated company membership rows, 37 active city staff, and 13 out-of-scope companies were verified.
- Candidate activation, hiring and promotion guards rejected unqualified agents.
- Diagnostics found three gaps in the original candidate: 16 inactive identities still had enrolled cycles, no archive lifecycle events, and 980/1,480 candidates lacked role templates.
- A separate test-only correction layer withdrew those 16 cycles while preserving evidence, added 16 archive events, and linked the 980 missing profiles to 40 reusable role templates. Final assertions passed on PR #112 run **47269512365**.
- The 17-row building-field repair was also validated in the separate PostgreSQL 17 fixture on PR #109.

Evidence: [PR #112](https://github.com/riyas433554-dot/autopolis-royal-v3/pull/112).

**Boundary:** company IDs 1–37 remain a provisional candidate registry, not an approved canonical stable-key registry. IDs 1 and 2 are demo-named; owner confirmation is still required. No production roster transition occurred.

## Remaining work — 60%

1. **RLS and data access:** 32 public tables have RLS enabled but zero policies. Design least-privilege policies from an approved identity/company ownership model; do not use blanket `USING (true)`.
2. **Trusted identity and route enforcement:** no trusted owner/member role mapping or reliable user-to-company ownership links are established. Integrate the auth guard only after the public/guest/member/owner/renderer route matrix and object ownership rules are approved and tested.
3. **Academy qualification:** the current 1,999 training cycles are enrolled; there is no passed/completed qualification evidence. Build and verify practical curriculum, independent evaluation and promotion/hiring gates before any candidate becomes an active worker.
4. **Canonical company registry:** resolve stable company keys, building slugs, role-template mapping, the two demo-named rows, and the 13 preserved rows with owner sign-off. Do not infer identity from numeric IDs.
5. **Production readiness:** verify a restorable backup, run the proposed changes on a restored copy, capture rollback ACLs, test every API/RPC caller and guest flow, then request explicit approval before production SQL.
6. **Auth hardening:** leaked-password protection remains disabled and requires a separate reviewed change.

## CI limitation

The focused verification workflows and Build Verify workflows listed above passed. Full Autopolis CI still fails at the repository-wide lint step on the known 111-finding baseline; install, unit tests and Render worker tests pass, and that workflow skips the production build after lint fails. Do not report full Autopolis CI as green.

## Change boundary

All work described here is on draft branches/PRs and disposable CI databases. No main-branch changes, production SQL/data changes, Supabase setting changes, Render changes, secret changes, merges or deployments were made.
