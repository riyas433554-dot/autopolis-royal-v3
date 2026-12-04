# Identity-to-Company Ownership Proposal — Design Only

**Baseline:** `main` at `727ac917d4e73b0c29bee830553ddc4d1392715b`  
**Date:** 2026-12-04  
**Status:** Draft proposal; no schema, policy, data, or route changes.

## 1. Verified current-state facts

The checked-in `supabase/schema.sql` establishes:

- `companies.id` is an integer primary key.
- `company_members` contains `company_id`, `agent_id`, `agent_name`, and `is_active`. It is an **agent roster**, not a human-user membership table.
- `profiles.id` is an integer serial primary key and has no `auth.users.id` foreign key.
- `conversations` and `messages` have no authenticated-user participant relation.
- `bookmarks` stores `user_email`, not an immutable Supabase Auth user UUID.
- The server API client uses `SUPABASE_SERVICE_ROLE_KEY`; queries through it do not inherit the browser user's RLS identity.

The source inventory also found caller-supplied `conversation_id` and `user_email` values in message/bookmark handlers. These values cannot establish ownership.

## 2. Non-negotiable identity rules

1. The immutable identity key is the Supabase Auth user UUID (`auth.users.id`), never email, display name, profile serial ID, company numeric ID, or a browser-supplied role.
2. Company access is relational: verified user UUID → active company membership → company ID.
3. City-wide privileges and company-scoped privileges are separate.
4. Company membership must be checked server-side for every object read/write; knowing a company ID is not permission.
5. Agent roster rows in `company_members` remain agent assignments. Do not repurpose or rename them as human-user memberships.
6. Owner lifecycle and renderer credentials remain separate service trust domains; neither becomes a generic user role.
7. OAuth's hashed, expiring, single-use state consumption remains intact. Any future account-to-company binding must be added without weakening that CSRF control.
8. Guest access is an explicit route capability, not a fake user identity such as the literal email `guest`.

## 3. Proposed additive identity tables

These are conceptual definitions, not approved DDL.

### A. `city_user_roles`

Purpose: assign narrowly scoped city-wide operator capabilities to authenticated users.

Suggested fields:

- `user_id uuid` → `auth.users(id)`
- `role text` → proposed values: `city_owner`, `city_admin`, `city_operator`, `city_auditor`
- `status text` → `active`, `suspended`, `revoked`
- `created_by uuid` → `auth.users(id)`, nullable for controlled bootstrap
- `created_at`, `updated_at`

Only a trusted server-side administrative process may create or change these assignments. No client may self-assign a city role.

### B. `company_user_memberships`

Purpose: map a human user to one company and one scoped role.

Suggested fields:

- `id uuid` primary key
- `user_id uuid` → `auth.users(id)`
- `company_id integer` → `companies(id)`
- `role text` → proposed values: `company_owner`, `company_admin`, `company_member`, `company_viewer`
- `status text` → `invited`, `active`, `suspended`, `revoked`
- `created_by uuid` → `auth.users(id)`
- `created_at`, `updated_at`, optional `accepted_at`

Suggested uniqueness: one membership row per `(user_id, company_id)`; status changes update the same membership rather than creating ambiguous active duplicates.

Do not impose a one-owner-per-company constraint until the product owner decides whether companies may have co-owners. Multiple company memberships per user should remain possible unless the product explicitly forbids it.

### C. Conversation participants

Add a separate relation conceptually equivalent to:

- `conversation_id` → `conversations(id)`
- `user_id` → `auth.users(id)`
- `participant_role` and `created_at`

A message read, send, or read-state update must verify the authenticated user is an active participant. Existing participant names/handles are not safe backfill keys.

### D. Profile linkage

If product profiles represent signed-in users, add a nullable unique `auth_user_id` reference to `auth.users(id)`. Do not reinterpret the existing integer `profiles.id` or merge fictional/social profiles with real login identities without a reviewed mapping.

## 4. Authorization decision matrix

| Request identity | Allowed scope | Must not imply |
|---|---|---|
| No token / guest | Explicit public reads and narrowly allowed public interactions | Private drafts, messages, company records, admin mutations |
| Valid authenticated user | Own profile, own bookmarks, own conversations; public capabilities | Company access merely from login |
| Active company member | Objects belonging to companies with active membership | Other companies or city-wide administration |
| Company owner/admin | Explicitly approved company-level administration | Other companies or city-wide lifecycle authority |
| City operator/admin | Explicitly approved city operations | Automatic access to external publishing or secrets |
| Owner lifecycle token | Existing specifically designated lifecycle/owner operations | Generic Supabase user identity |
| Renderer credential | Exact renderer queue/storage/callback operations | Browser user or company membership |
| OAuth callback | Provider callback after valid, unexpired, unconsumed state | Initiating user's general API authority |

## 5. Unresolved product decisions — do not guess

1. Is Autopolis a single-owner city control plane, a multi-tenant SaaS platform, or a hybrid?
2. Can external human users own companies, or are all 37 companies controlled by one city owner?
3. Can a company have multiple owners and admins?
4. Which pages and data fields are intentionally public?
5. Are guest comments/reviews/bookmarks required to persist across devices? If yes, which anonymous identity mechanism is acceptable?
6. Are existing social profiles real user accounts, fictional city personas, or a mixture?
7. Who is authorized to bootstrap the first city owner, and how is that action audited?

Until these are answered, no production membership backfill or RLS policy should be authored.

## 6. Required authorization tests before route enforcement

For every route and data object, cover:

- Guest/no token: approved public path succeeds; private path is denied.
- Invalid/expired token: denied with no mutation.
- Authenticated user A: own records succeed.
- Authenticated user B: cross-user IDs and conversation IDs are denied.
- Company A member: company A succeeds; company B is denied.
- Suspended/revoked membership: denied immediately.
- Company owner/admin: only explicitly approved company operations succeed.
- City role: only explicitly approved city operations succeed.
- Owner lifecycle token: owner-only legacy route works; ordinary user token cannot substitute.
- Renderer token: exact renderer operation works; user/owner tokens cannot substitute.
- OAuth: wrong provider, expired state, replayed state, or missing state cannot bind or save an account.

Tests must assert both response and absence of unauthorized database writes. Route tests should use an isolated disposable database or deterministic repository fakes; never production data.

## 7. Safe rollout sequence

1. Approve the tenancy and role decisions above.
2. Add additive identity mapping tables in a local/disposable database only.
3. Seed test users and two companies; verify positive and negative membership cases.
4. Add route-level auth using verified Supabase `getUser(token)`, keeping guest/public endpoints explicitly allowlisted.
5. Add object-level membership/participant checks before service-role queries or mutations.
6. Keep service credentials isolated; add user-scoped Supabase clients where RLS enforcement is intended.
7. Rehearse data mapping, backup, restore, rollback, and revocation behavior.
8. Only after explicit approval consider production migration and staged enforcement.

## 8. Explicit non-actions

- No production or local database schema was changed.
- No SQL migration or RLS policy was created.
- No user/company memberships were inferred or backfilled.
- No API route behavior, Render setting, secret, deployment, or publishing configuration was changed.
- This document is a proposal, not a production-ready security sign-off.


## 9. Recommended default for Autopolis Royal V3

Based on the stated product objective (one owner operating one city containing 37 internal companies), the safest low-complexity default is a **single-city-owner control plane**, not a multi-tenant SaaS ownership model:

- One immutable Supabase Auth UUID is the primary human owner identity.
- Optional city staff roles may be added later with narrow scopes such as auditor, operator, or company workflow manager.
- The 37 companies remain internal business units in the city registry; they are not automatically separate customer tenants.
- Company access for human staff should be an optional scoped assignment only if the product actually introduces staff who must be restricted to selected companies.
- Agents remain assigned through the existing agent roster and company/building mappings. Do not confuse agent assignment with human login membership.
- Owner lifecycle credentials remain a separate machine/service credential for existing automation endpoints. Long term, prefer a managed service identity or narrowly scoped server-side authorization, but do not silently replace the current credential.
- Guest/public social and discovery flows remain explicitly allowlisted; guest identity must not be represented by a shared fake email.

This default avoids inventing 37 human company owners and avoids an unnecessary multi-tenant migration. Before implementation, confirm only whether additional human operators need restricted company scopes. Until that requirement exists, do not create a mandatory `company_user_memberships` table.

### Suggested minimal identity shape (proposal only)

1. `city_user_roles(user_id uuid references auth.users(id), role, status, created_at, created_by)` — one or a few trusted city-level users.
2. Optional `city_company_scopes(user_id uuid, company_id integer references companies(id), permission, status)` — create only when a real staff-scope requirement exists.
3. Optional `profile_auth_links(profile_id integer references profiles(id), auth_user_id uuid unique references auth.users(id))` — only after distinguishing real login profiles from fictional/social personas.
4. Conversation participants should link verified auth UUIDs only for conversations that are genuinely private human conversations; city persona/guest conversations need a separate explicit model.

No schema or data changes are authorized by this proposal.
