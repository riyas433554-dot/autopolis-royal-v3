# Memory schema v4 draft review

**Status: draft only — not applied to Supabase.**

Source: Vyom Construction Memory & Knowledge team task #105.

## Verified against live schema
- `companies.id` and `agents.id` are INTEGER.
- `company_id` and `agent_id` are nullable INTEGER foreign keys.
- `tenant_id` and `user_id` are UUID values without FKs to assumed `tenants` or `profiles` tables.
- Up and rollback scripts are separate.
- RLS is enabled; client policies are intentionally absent; service_role receives access.

## Required before production application
1. Validate the full SQL against a disposable Supabase/Postgres database or transaction rollback.
2. Verify all FK column types and grant syntax.
3. Implement the Supabase persistence adapter and map tenant/user IDs from the authenticated server context.
4. Add retention/expiry and deletion propagation tests.
5. Obtain owner review before applying the migration to production.

The in-memory MemoryStore prototype is not yet connected to this schema.
