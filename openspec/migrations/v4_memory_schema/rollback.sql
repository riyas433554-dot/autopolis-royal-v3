-- ============================================================================
-- Memory Schema v4 — rollback.sql
-- Project: vyom-construction | Company: 16 | Priority: critical
-- ============================================================================
-- Drops all tables created by up.sql in reverse dependency order.
-- Sequences owned by dropped columns are dropped automatically by PostgreSQL.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Rollback order (reverse of creation, respecting FK dependencies):
--   1. memory_idempotency          (no dependents)
--   2. memory_embedding_metadata   (depends on agent_memories)
--   3. memory_audit_events         (no dependents)
--   4. agent_memories              (depends on memory_sources; self-referential)
--   5. memory_sources              (referenced by agent_memories)
-- ----------------------------------------------------------------------------

DROP TABLE IF EXISTS public.memory_idempotency CASCADE;
DROP TABLE IF EXISTS public.memory_embedding_metadata CASCADE;
DROP TABLE IF EXISTS public.memory_audit_events CASCADE;
DROP TABLE IF EXISTS public.agent_memories CASCADE;
DROP TABLE IF EXISTS public.memory_sources CASCADE;

-- ----------------------------------------------------------------------------
-- Verification queries (run after rollback to confirm clean state)
-- ----------------------------------------------------------------------------
-- SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'memory_%';
-- -- Should return zero rows.
