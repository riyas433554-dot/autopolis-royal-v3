-- Durable video-render queue. Apply only after reviewing the staged PGMQ rollout.
CREATE SCHEMA IF NOT EXISTS pgmq;
CREATE EXTENSION IF NOT EXISTS pgmq WITH SCHEMA pgmq;

SELECT pgmq.create('autopolis_video_render');

-- The PGMQ schema is not exposed through the Data API. Only the backend
-- service_role receives direct privileges needed by the invoker RPC wrappers.
GRANT USAGE ON SCHEMA pgmq TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgmq TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgmq TO service_role;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA pgmq TO service_role;

CREATE OR REPLACE FUNCTION public.autopolis_enqueue_video_render(
  p_task_id bigint,
  p_job_id uuid,
  p_provider text,
  p_message jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = pg_catalog, pgmq
AS $$
DECLARE
  v_render_row_id bigint;
  v_message_id bigint;
BEGIN
  IF p_task_id IS NULL OR p_task_id <= 0 OR p_job_id IS NULL THEN
    RAISE EXCEPTION 'A valid task ID and render job ID are required';
  END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('external', 'private_test') THEN
    RAISE EXCEPTION 'Unsupported render provider';
  END IF;
  IF jsonb_typeof(p_message) IS DISTINCT FROM 'object'
     OR p_message->>'job_id' IS DISTINCT FROM p_job_id::text
     OR (p_message->>'task_id')::bigint IS DISTINCT FROM p_task_id
     OR jsonb_typeof(p_message->'job_created_at') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_message->'payload') IS DISTINCT FROM 'object'
     OR (p_message->'payload'->>'task_id')::bigint IS DISTINCT FROM p_task_id
     OR NULLIF(p_message->'payload'->>'callback_url', '') IS NULL THEN
    RAISE EXCEPTION 'Invalid video render queue message';
  END IF;

  UPDATE public.video_render_jobs
     SET renderer_job_id = p_job_id::text,
         provider = p_provider,
         status = 'submitted',
         submitted_at = clock_timestamp(),
         error = NULL,
         updated_at = clock_timestamp()
   WHERE task_id = p_task_id
     AND status = 'submitting'
     AND renderer_job_id IS NULL
   RETURNING id INTO v_render_row_id;

  IF v_render_row_id IS NULL THEN
    RAISE EXCEPTION 'Render row is no longer eligible for queue submission';
  END IF;

  SELECT * INTO v_message_id
    FROM pgmq.send('autopolis_video_render', p_message);

  IF v_message_id IS NULL THEN
    RAISE EXCEPTION 'PGMQ did not return a queue message ID';
  END IF;

  RETURN v_message_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.autopolis_claim_video_render(
  p_visibility_timeout_seconds integer DEFAULT 900,
  p_batch_size integer DEFAULT 1
)
RETURNS TABLE(
  msg_id bigint,
  read_ct bigint,
  enqueued_at timestamptz,
  vt timestamptz,
  message jsonb
)
LANGUAGE sql
SET search_path = pg_catalog, pgmq
AS $$
  SELECT q.msg_id, q.read_ct, q.enqueued_at, q.vt, q.message
    FROM pgmq.read(
      'autopolis_video_render',
      greatest(30, least(coalesce(p_visibility_timeout_seconds, 900), 3600)),
      greatest(1, least(coalesce(p_batch_size, 1), 1))
    ) AS q;
$$;

CREATE OR REPLACE FUNCTION public.autopolis_heartbeat_video_render(
  p_message_id bigint,
  p_visibility_timeout_seconds integer DEFAULT 900
)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = pg_catalog, pgmq
AS $$
DECLARE
  v_message record;
BEGIN
  IF p_message_id IS NULL OR p_message_id <= 0 THEN
    RETURN false;
  END IF;
  SELECT * INTO v_message
    FROM pgmq.set_vt(
      'autopolis_video_render',
      p_message_id,
      greatest(30, least(coalesce(p_visibility_timeout_seconds, 900), 3600))
    );
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.autopolis_ack_video_render(p_message_id bigint)
RETURNS boolean
LANGUAGE sql
SET search_path = pg_catalog, pgmq
AS $$
  SELECT pgmq.delete('autopolis_video_render', p_message_id);
$$;

REVOKE ALL ON FUNCTION public.autopolis_enqueue_video_render(bigint, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autopolis_claim_video_render(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autopolis_heartbeat_video_render(bigint, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.autopolis_ack_video_render(bigint) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.autopolis_enqueue_video_render(bigint, uuid, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.autopolis_claim_video_render(integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.autopolis_heartbeat_video_render(bigint, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.autopolis_ack_video_render(bigint) TO service_role;
