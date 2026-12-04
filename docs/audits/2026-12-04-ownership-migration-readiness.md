# Ownership Migration Readiness — Route and Backfill Design

**Baseline:** main at 727ac917d4e73b0c29bee830553ddc4d1392715b  
**Parent audit:** PR #115, 100fdec0c0b416353065e5c29cea87c5c5fa5638  
**Status:** Design and test specification only. No DDL, migration, route enforcement, data update, or production action.

## 1. Product model used for this design

Autopolis Royal V3 is treated as one city control plane operated by one human owner, with 37 companies as internal business units. These are not assumed to be 37 separate SaaS tenants.

The only required human identity relation for the first rollout is:
- Supabase Auth UUID → active city role.
- One bootstrap owner, provisioned by a trusted out-of-band process.
- Optional city staff roles only when the product actually needs them.
- No mandatory human company_user_memberships table at this stage.
- Existing company_members remains the agent roster and is never repurposed.

This is a proposed product interpretation based on the documented single-owner city model, not permission to create the first owner or change live data.

## 2. Source-verified route facts

The following current handlers were read at the baseline commit:

| Route | Current data behavior | Ownership conclusion |
|---|---|---|
| api/messages.js | Lists every conversation; fetches messages by caller-supplied conversation_id; inserts messages into supplied conversation; marks supplied conversation/messages read. | No safe current owner/participant key. Requires a participant relation before private access can be enabled. |
| api/notifications.js | Lists latest 50 rows; marks one or all unread notifications read. Table has no recipient column. | Cannot be made per-user by guessing. First decide whether rows are city-wide system notices or private user notices. |
| api/profiles.js | Publicly lists profiles; updates arbitrary profile by integer ID, including name/bio and follower count. | Public profile reads can remain. Editing requires an explicit profile claim/link; integer ID and handle are not proof. |
| api/scheduled.js | Lists all scheduled posts; creates, edits, deletes rows by supplied ID; table has no owner/company key. | Treat as city-owner-only planner in initial single-owner model. Do not infer owner from platform or content. |
| api/posts.js | Public feed read; create accepts author name/handle; edit/delete accepts arbitrary post ID; like/share counters are global. | Keep public feed and public engagement policy separate from private draft ownership. Caller-supplied author labels do not prove ownership. |
| api/companies.js | Publicly lists companies; create/reset/borrow actions affect company, treasury, posts and activity. | Public company discovery can remain; city-level mutations require city role. |
| api/members.js | Reads and mutates company_members rows containing agent assignments. | City-owner/admin operation only; these rows are not human memberships. |
| api/bookmarks.js | Email-keyed bookmark reads/writes. | PR #117 is an interim verified-email guard; final design should use Auth UUID. |

The schema confirms that conversations, messages, notifications, profiles, and scheduled_posts lack a Supabase Auth UUID owner/recipient/participant relation. company_members contains agent fields, not human-user IDs.

## 3. Proposed minimum additive data model

Do not add tables that are not needed by the single-owner model.

### A. City role registry

A minimal city_user_roles relation should reference auth.users(id) and contain a constrained role, status, audit timestamps, and the actor who provisioned it.

Initial permitted role:
- city_owner — one explicitly bootstrapped owner UUID.

Possible later roles, only after workflows are specified:
- city_auditor
- city_operator

No client-side self-enrollment or role assignment. A user being authenticated does not make them city staff.

### B. Conversation participants

Add a participant relation keyed by conversation_id and user_id, with active/revoked state and participant role. Every message read, send, delete, and read-state update must first prove active participation.

**Backfill rule:** do not map existing conversations from participant_name, participant_handle, message sender names, email guesses, or UI labels. These are mutable/unverified strings. Existing conversations stay inaccessible to ordinary users until the owner explicitly claims/maps each one or the product deliberately classifies it as public demo content.

### C. Profiles

Add a nullable unique Auth UUID link to profiles only after a verified claim flow is designed. Preserve the integer profile primary key and all existing social/persona rows.

**Backfill rule:** no automatic matching by name, handle, email, or avatar. An account owner must prove control through an authenticated claim flow or a trusted owner-assisted mapping. Unclaimed profiles remain public/read-only; profile editing is denied.

### D. Notifications

First classify notification rows:
1. City-wide event/system notice — public or city dashboard scope, with read state not stored globally per user.
2. Private user notification — requires recipient Auth UUID and per-user read state.

The current schema does not distinguish these. Do not retrofit the existing global is_read bit into a per-user concept. If private notifications are required, add a recipient relation/read-receipt table and leave existing rows classified as legacy/system until reviewed.

### E. Scheduled posts and drafts

In the single-owner model, new scheduled items should record the creating Auth UUID and be writable only by the city owner. Existing rows have no creator field.

**Backfill rule:** existing scheduled rows may be assigned to the city owner only after the owner explicitly confirms that the entire existing planner is city-owned. Until then, keep them in a legacy-unclaimed state and block ordinary-user access. Do not infer ownership from platform, content, or schedule time.

### F. Bookmarks

Move toward user_id uuid references auth.users(id) with uniqueness on (user_id, post_id). Preserve current email-keyed rows during transition. PR #117's verified-email behavior is a temporary bridge, not proof that email is an immutable identity.

**Backfill rule:** email-to-UUID mapping is permitted only when the email exactly matches a verified Auth user's current confirmed email and uniqueness is proven. Ambiguous, unverified, shared, or missing emails remain unclaimed. Keep guest bookmarks separate; do not assign shared guest rows to the first user who logs in.

## 4. Migration safety rules

1. Expand first: nullable new columns/tables, no destructive rename/drop.
2. Take and verify a restorable backup before any live migration.
3. Run migration and backfill only against a disposable database first.
4. Snapshot row counts and key distributions before and after every backfill.
5. Backfill only deterministic, one-to-one mappings with explicit provenance.
6. Quarantine ambiguous rows; never use a catch-all owner assignment.
7. Add constraints only after orphan/duplicate checks pass.
8. Keep old columns readable during a dual-read transition; remove them only in a separately approved cleanup.
9. Revoke/suspend access immediately in authorization checks, not by relying on stale frontend state.
10. Keep owner lifecycle and renderer credentials in their existing separate trust domains.

## 5. Required disposable-database test scenarios

### City role
- No token, invalid token, and authenticated non-owner cannot create/update/delete city companies, agent roster, scheduled posts, or resources.
- The exact active city-owner UUID can perform only explicitly allowed city operations.
- Suspended/revoked owner role is denied immediately.
- User cannot self-assign city_owner or change another user's role.

### Conversations/messages
- Participant A can read/send/update read state for their conversation.
- User B cannot read messages, send into, or mark read for A's conversation even when B knows its integer ID.
- A revoked participant is denied.
- Missing/unmapped legacy conversation is denied to ordinary users.
- Denied requests perform zero message/conversation writes.

### Profiles
- Public GET exposes only approved public fields.
- User A cannot edit profile B by supplying B's integer ID or handle.
- Unclaimed legacy profile cannot be edited by an authenticated user.
- Successful claim links exactly one Auth UUID to one profile; duplicate claims fail.

### Notifications
- Public/system notice reads do not mutate a global read bit.
- User A cannot read or mark User B's private notification as read.
- A private notification with no recipient is inaccessible until classified.
- Bulk mark-read affects only the current user's receipt rows.

### Scheduled posts and social
- Non-owner cannot list private scheduled drafts or mutate by guessed ID.
- City owner can manage city planner rows.
- Public posts remain readable without login.
- A user cannot edit/delete another user's draft by guessed post ID.
- Public likes/shares/comments remain separately rate-limited and cannot change author/owner fields.

### Backfill
- Exact verified email with one Auth UUID maps once.
- Duplicate/ambiguous email, missing Auth user, unconfirmed email, shared guest scope, or mismatched profile handle remains unclaimed.
- Re-running the migration is idempotent and does not duplicate memberships or alter quarantined rows.
- Before/after row counts and ownership distributions match the expected fixture.

Every denial test must assert both the HTTP response and zero unauthorized database writes.

## 6. Rollout gates

| Gate | Required evidence | Current status |
|---|---|---|
| Product model | Single-owner vs multi-tenant decision | Proposed single-owner model; owner confirmation still required |
| Identity bootstrap | Verified owner Auth UUID + audited provisioning method | Not available in source; not provisioned |
| Schema expansion | Additive migration passes disposable PostgreSQL tests | Not started |
| Backfill | Deterministic mapping report; ambiguous rows quarantined | Not started |
| Route enforcement | Route tests for guest, owner, cross-user, and revoked-role cases | Not started for these route families |
| RLS | Least-privilege policies tested with user-scoped client | Not ready; service-role APIs bypass browser RLS |
| Recovery | Backup restore + rollback rehearsal | Not established for this workstream |
| Production rollout | Explicit approval after all gates | Not authorized |

## 7. Explicit non-actions

- No production or disposable database was changed.
- No migration SQL or RLS policy was added.
- No existing user, profile, conversation, notification, schedule, bookmark, or company row was backfilled.
- No API handler, Render setting, secret, deployment, merge, or publishing mode was changed.
- This document is a readiness/test specification, not a production security sign-off.
