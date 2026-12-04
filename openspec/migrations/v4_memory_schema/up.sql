-- ============================================================================
-- Memory Schema v4 — up.sql
-- Project: vyom-construction | Company: 16 | Priority: critical
-- ============================================================================
-- Creates: memory_sources, agent_memories, memory_audit_events,
--          memory_embedding_metadata, memory_idempotency
-- RLS enabled on every table. No client policies.
-- REVOKE from public/anon/authenticated; GRANT to service_role (+ sequences).
-- No DROP statements in this file.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Precondition checks: referenced parent tables must exist
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'companies'
  ) THEN
    RAISE EXCEPTION 'Precondition failed: public.companies(id) does not exist. Cannot create FK company_id.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'agents'
  ) THEN
    RAISE EXCEPTION 'Precondition failed: public.agents(id) does not exist. Cannot create FK agent_id.';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- memory_sources
-- Stores source type / ref / metadata for memory ingestion.
-- ----------------------------------------------------------------------------
CREATE TABLE public.memory_sources (
  id              BIGSERIAL    PRIMARY KEY,
  tenant_id       UUID         NOT NULL,
  user_id         UUID         NOT NULL,
  company_id      INTEGER      NULL     REFERENCES public.companies(id) ON DELETE SET NULL,
  agent_id        INTEGER      NULL     REFERENCES public.agents(id) ON DELETE SET NULL,
  source_type     TEXT         NOT NULL,
  source_ref      TEXT         NOT NULL,
  source_metadata JSONB        NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- agent_memories
-- Core memory entity with lifecycle status, self-referential links, retention.
-- ----------------------------------------------------------------------------
CREATE TABLE public.agent_memories (
  id                  BIGSERIAL    PRIMARY KEY,
  tenant_id           UUID         NOT NULL,
  user_id             UUID         NOT NULL,
  company_id          INTEGER      NULL     REFERENCES public.companies(id) ON DELETE SET NULL,
  agent_id            INTEGER      NULL     REFERENCES public.agents(id) ON DELETE SET NULL,
  source_id           BIGINT       NULL     REFERENCES public.memory_sources(id) ON DELETE SET NULL,
  memory_type         TEXT         NOT NULL,
  content             JSONB        NOT NULL DEFAULT '{}'::jsonb,
  confidence          NUMERIC(3,2) NOT NULL DEFAULT 1.00 CHECK (confidence >= 0 AND confidence <= 1),
  provenance          JSONB        NOT NULL DEFAULT '{}'::jsonb,
  status              TEXT         NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active','superseded','contradicted','forgotten')),
  supersedes          BIGINT       NULL     REFERENCES public.agent_memories(id) ON DELETE SET NULL,
  superseded_by       BIGINT       NULL     REFERENCES public.agent_memories(id) ON DELETE SET NULL,
  contradicts         BIGINT       NULL     REFERENCES public.agent_memories(id) ON DELETE SET NULL,
  contradicted_by     BIGINT       NULL     REFERENCES public.agent_memories(id) ON DELETE SET NULL,
  retention_days      INTEGER      NULL,
  expires_at          TIMESTAMPTZ  NULL,
  deleted_at          TIMESTAMPTZ  NULL,
  version             INTEGER      NOT NULL DEFAULT 1,
  idempotency_key     TEXT         NULL,
  created_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- memory_audit_events
-- Audit trail distinguishing user actor (UUID) from service/system actor.
-- ----------------------------------------------------------------------------
CREATE TABLE public.memory_audit_events (
  id             BIGSERIAL    PRIMARY KEY,
  tenant_id      UUID         NOT NULL,
  user_id        UUID         NOT NULL,
  company_id     INTEGER      NULL     REFERENCES public.companies(id) ON DELETE SET NULL,
  agent_id       INTEGER      NULL     REFERENCES public.agents(id) ON DELETE SET NULL,
  event_type     TEXT         NOT NULL,
  actor_user_id  UUID         NULL,          -- human/user actor
  actor_service  TEXT         NULL,          -- service/system actor (e.g. 'ingestion-worker')
  target_table   TEXT         NOT NULL,
  target_id      BIGINT       NOT NULL,
  old_values     JSONB        NULL,
  new_values     JSONB        NULL,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- memory_embedding_metadata
-- Embedding metadata only. pgvector is NOT installed here.
-- ----------------------------------------------------------------------------
CREATE TABLE public.memory_embedding_metadata (
  id                BIGSERIAL    PRIMARY KEY,
  memory_id         BIGINT       NOT NULL REFERENCES public.agent_memories(id) ON DELETE CASCADE,
  tenant_id         UUID         NOT NULL,
  user_id           UUID         NOT NULL,
  embedding_model   TEXT         NOT NULL,
  embedding_provider TEXT        NOT NULL,
  embedding_dimensions INTEGER   NOT NULL,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- memory_idempotency
-- Idempotency keys unique per tenant/user/operation/key.
-- ----------------------------------------------------------------------------
CREATE TABLE public.memory_idempotency (
  id                BIGSERIAL    PRIMARY KEY,
  tenant_id         UUID         NOT NULL,
  user_id           UUID         NOT NULL,
  operation         TEXT         NOT NULL,
  idempotency_key   TEXT         NOT NULL,
  request_fingerprint TEXT      NOT NULL,
  result            JSONB        NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, operation, idempotency_key)
);

-- ----------------------------------------------------------------------------
-- Indexes
-- ----------------------------------------------------------------------------
CREATE INDEX idx_memory_sources_tenant_user ON public.memory_sources(tenant_id, user_id);
CREATE INDEX idx_memory_sources_company ON public.memory_sources(company_id);
CREATE INDEX idx_memory_sources_agent ON public.memory_sources(agent_id);

CREATE INDEX idx_agent_memories_tenant_user ON public.agent_memories(tenant_id, user_id);
CREATE INDEX idx_agent_memories_company ON public.agent_memories(company_id);
CREATE INDEX idx_agent_memories_agent ON public.agent_memories(agent_id);
CREATE INDEX idx_agent_memories_source ON public.agent_memories(source_id);
CREATE INDEX idx_agent_memories_status ON public.agent_memories(status);
CREATE INDEX idx_agent_memories_supersedes ON public.agent_memories(supersedes);
CREATE INDEX idx_agent_memories_superseded_by ON public.agent_memories(superseded_by);
CREATE INDEX idx_agent_memories_contradicts ON public.agent_memories(contradicts);
CREATE INDEX idx_agent_memories_contradicted_by ON public.agent_memories(contradicted_by);
CREATE INDEX idx_agent_memories_expires_at ON public.agent_memories(expires_at);
CREATE INDEX idx_agent_memories_deleted_at ON public.agent_memories(deleted_at);
CREATE INDEX idx_agent_memories_idempotency_key ON public.agent_memories(idempotency_key);

CREATE INDEX idx_memory_audit_events_tenant_user ON public.memory_audit_events(tenant_id, user_id);
CREATE INDEX idx_memory_audit_events_event_type ON public.memory_audit_events(event_type);
CREATE INDEX idx_memory_audit_events_actor_user ON public.memory_audit_events(actor_user_id);
CREATE INDEX idx_memory_audit_events_actor_service ON public.memory_audit_events(actor_service);
CREATE INDEX idx_memory_audit_events_target ON public.memory_audit_events(target_table, target_id);

CREATE INDEX idx_memory_embedding_metadata_memory ON public.memory_embedding_metadata(memory_id);
CREATE INDEX idx_memory_embedding_metadata_tenant_user ON public.memory_embedding_metadata(tenant_id, user_id);

CREATE INDEX idx_memory_idempotency_tenant_user_op_key ON public.memory_idempotency(tenant_id, user_id, operation, key);

-- ----------------------------------------------------------------------------
-- Row Level Security: enabled on every table, no client policies
-- ----------------------------------------------------------------------------
ALTER TABLE public.memory_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_embedding_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memory_idempotency ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- Privileges: revoke from public/anon/authenticated, grant to service_role
-- ----------------------------------------------------------------------------
REVOKE ALL ON public.memory_sources FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.agent_memories FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.memory_audit_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.memory_embedding_metadata FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.memory_idempotency FROM PUBLIC, anon, authenticated;

REVOKE ALL ON SEQUENCE public.memory_sources_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.agent_memories_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.memory_audit_events_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.memory_embedding_metadata_id_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.memory_idempotency_id_seq FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.memory_sources TO service_role;
GRANT ALL ON public.agent_memories TO service_role;
GRANT ALL ON public.memory_audit_events TO service_role;
GRANT ALL ON public.memory_embedding_metadata TO service_role;
GRANT ALL ON public.memory_idempotency TO service_role;

GRANT USAGE, SELECT ON SEQUENCE public.memory_sources_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.agent_memories_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.memory_audit_events_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.memory_embedding_metadata_id_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.memory_idempotency_id_seq TO service_role;

-- ----------------------------------------------------------------------------
-- Verification queries (run after applying)
-- ----------------------------------------------------------------------------
-- SELECT count(*) AS memory_sources_count FROM public.memory_sources;
-- SELECT count(*) AS agent_memories_count FROM public.agent_memories;
-- SELECT count(*) AS memory_audit_events_count FROM public.memory_audit_events;
-- SELECT count(*) AS memory_embedding_metadata_count FROM public.memory_embedding_metadata;
-- SELECT count(*) AS memory_idempotency_count FROM public.memory_idempotency;
-- SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'memory_%';

-- ============================================================================
-- Schema-to-existing-tables map
-- ----------------------------------------------------------------------------
-- public.companies(id)        -> referenced by memory_sources.company_id, agent_memories.company_id,
--                                memory_audit_events.company_id (ON DELETE SET NULL)
-- public.agents(id)           -> referenced by memory_sources.agent_id, agent_memories.agent_id,
--                                memory_audit_events.agent_id (ON DELETE SET NULL)
-- public.memory_sources(id)   -> referenced by agent_memories.source_id (ON DELETE SET NULL)
-- public.agent_memories(id)   -> self-referenced by supersedes/superseded_by/contradicts/contradicted_by
--                                and by memory_embedding_metadata.memory_id (ON DELETE CASCADE)
-- ============================================================================
