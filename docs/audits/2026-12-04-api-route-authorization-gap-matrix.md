# API Route Authorization Gap Matrix

**Baseline:** `main` at `727ac917d4e73b0c29bee830553ddc4d1392715b`  
**Reviewed:** 2026-12-04  
**Scope:** Static source inspection of all 48 `api/*.js` files. This includes HTTP handlers and shared utilities; it is not a runtime penetration test.

## 1. Executive result

- All 48 API source files were enumerated and reviewed for route methods, Supabase Auth `getUser(token)`, owner lifecycle checks, renderer/internal credentials, and database table access.
- No current route handler calls the new Supabase Auth guard or validates a browser session with `auth.getUser(token)`.
- Several endpoints use the owner lifecycle token for privileged operations. This is a separate service credential and must not be replaced by a user session.
- Many handlers use the service-role Supabase client. Their route-level checks therefore determine access; browser RLS does not automatically constrain these server-side queries.
- The current code has both intended public surfaces and high-risk unowned mutations. Do not blanket-require login on every route: that would break guest/public behavior and still would not provide object-level authorization.

## 2. High-priority gaps confirmed in source

| Route | Current source behavior | Risk / required next control |
|---|---|---|
| `messages` | GET reads a caller-selected `conversation_id`; GET without it lists conversations; POST inserts into supplied conversation; PUT marks supplied conversation read. No participant ownership check. | Cross-conversation read/write and read-state tampering. Requires participant identity model before enforcement. |
| `bookmarks` | GET filters by caller-supplied `user_email` or literal `guest`; POST accepts caller-supplied email. | Identity spoofing / cross-user bookmark access. Requires Auth UUID linkage and an explicit guest identity policy. |
| `notifications` | GET lists notifications; PUT updates one or all unread rows without user ownership. | Cross-user disclosure and read-state mutation. Needs recipient ownership model. |
| `profiles` | GET lists profiles; PUT updates a supplied profile ID/name/bio/action without verified user-to-profile ownership. | Profile impersonation / cross-profile modification. Needs reviewed profile-to-auth mapping. |
| `scheduled` | GET lists scheduled posts; POST/PUT/DELETE mutate scheduled content by supplied fields/ID. | Cross-user/cross-company planner access. Needs owner relation and draft/public policy. |
| `posts` | GET is public; POST accepts caller-supplied author fields; PUT/DELETE target supplied post ID without author/owner checks. | Public read may be intended; write and edit/delete ownership are not enforced. Preserve intended public publishing separately. |
| `comments` | GET is public; POST accepts caller-supplied author name and post ID. | Public comments may be intended, but rate/abuse and identity controls are absent. Do not silently convert to login-only. |
| `resources` | GET lists resources; POST/DELETE mutate resources without visible authorization. | Shared library write/delete is unrestricted at handler level. Requires city-owner/curator permissions. |
| `members` | GET reads company agent roster; POST/PUT/DELETE modify company roster using supplied IDs; no human-user company membership check. | Company roster changes can be made without an authenticated company/city authority. Note: `company_members` is agent roster, not user membership. |
| `companies` | GET and POST/PUT routes access company and related records; no Supabase Auth user check visible. | Company data and administrative mutations lack human ownership enforcement. |
| `clients` | Client leads/deals and related company/post/treasury records are accessed through service-role client without visible human-user gate. | Business/private CRM data and mutations need company/city scope. |
| `dispatch` | GET/POST/PUT dispatch inbox and task creation/update without visible owner/user gate. | Internal operations and task creation exposed unless another deployment layer protects route. No such protection is established by this source review. |
| `agents`, `awards`, `activity`, `reviews`, `treasury` | Read and/or mutation handlers use service-role queries; no Supabase Auth user validation visible in the inspected handlers. | Confirm which data is intentionally public; gate privileged mutations and private fields by explicit role/scope. |

## 3. Existing service-token boundaries — preserve and test

| Route | Existing control | Follow-up |
|---|---|---|
| `connected` | POST and DELETE require exact `AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN`; GET currently returns provider setup/account metadata without that check. | Protect GET metadata without breaking the current Connected page; likely split public provider readiness from owner-only account details or add owner-token loading UX. |
| `agent-run` | Owner lifecycle token required for execution path. | Add negative/positive route tests; do not accept ordinary Supabase user token as substitute. |
| `execution-report` | Owner lifecycle token required. | Test owner token, missing token and wrong token. |
| `lifecycle` | GET is currently readable; POST lifecycle operations require owner token. | Decide whether GET is intentionally public; test privileged writes. |
| `eccimport` | POST requires lifecycle admin token. | Add route-level tests for 401/503 and ensure no import side effects. |
| `video-render-retry` | POST requires owner token and renderer configuration. | Test user/renderer tokens cannot substitute for owner token. |
| `youtube-publish` | Publishing path requires owner token and stored OAuth token handling. | Preserve publishing freeze; tests must use fakes and must not contact provider APIs. |
| `outputs`, `deliverable-files`, `download-deliverable` | Private draft deliverables require owner token; some public statuses remain readable. | Preserve public/draft distinction; test object status and owner boundary. |
| `tasks` | Owner token is required for sensitive YouTube account/reference configuration fields, not for all task operations. | This is field-level privilege, not complete task ownership authorization. Add cross-company task tests after tenancy model approval. |
| `video-render-callback`, renderer/storage helpers | Separate callback/renderer trust boundary; not a browser Supabase session. | Verify exact callback secret/signature and object/job binding in a dedicated audit; never use the user token for worker callbacks. |

## 4. Public/guest routes — do not blanket-lock

The source includes intended public/guest product surfaces, including public building/company discovery, social feed reads, comments, and guest-compatible browser API calls. The correct policy is a per-method and per-object allowlist:

- Public GET may remain unauthenticated only for approved fields and rows.
- Public POST must have explicit abuse controls and allowed fields; it must not grant author/admin identity.
- Authenticated requests must derive identity from verified Supabase Auth, not caller-supplied names/emails/IDs.
- Private object reads/writes must verify owner/participant/company membership server-side.
- Guest requests must retain their existing documented capability where product behavior requires it.

## 5. Required route test matrix

For every endpoint/method that reads or mutates data, test:

1. No token: intended public/guest operation succeeds; private operation returns 401/403.
2. Malformed/expired token: no data leak and no mutation.
3. User A vs User B: cross-user IDs cannot read/update/delete.
4. Company A member vs Company B object: cross-company access denied.
5. Suspended/revoked membership: denied immediately.
6. Company owner/admin: only explicitly allowed company operations succeed.
7. City owner/admin: only explicitly allowed city operations succeed.
8. Owner lifecycle token: exact owner-only route/field works; ordinary user token does not.
9. Renderer/callback credential: only exact worker operation works; cannot act as a browser user.
10. OAuth callback: missing, wrong-provider, expired, or replayed state cannot bind/save accounts.

Every denial test must assert no database write occurred. Tests must use deterministic fakes or a disposable test database.

## 6. Recommended implementation order

1. Keep PR #110 token propagation and PR #113 Supabase Auth validation separate; neither alone grants authorization.
2. Add route test seams and cover existing owner-token routes first (low ambiguity, no tenant-schema dependency).
3. Define public/guest method allowlist and add negative mutation tests.
4. Approve identity/tenant decisions from the ownership proposal.
5. Add additive Auth UUID ↔ profile/company membership relations in a disposable database.
6. Enforce verified user + object ownership/participant/company membership before service-role queries.
7. Rehearse RLS, backup, restore and rollback before any production migration.

## 7. Explicit limitations and non-actions

- This is static source analysis, not dynamic exploit verification or a formal penetration test.
- No database schema, RLS policy, user/company membership, production data, Render setting, secret, deployment, or publishing mode was changed.
- No route was blanket-gated because guest behavior and ownership semantics are not yet approved.
- OAuth state hash/single-use consume flow must remain unchanged in future changes.
