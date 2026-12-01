INSERT INTO public.video_render_jobs(task_id, provider, status)
VALUES (91, 'external', 'submitting');

SET ROLE service_role;
DO $$
DECLARE
  v_message_id bigint;
  v_message record;
  v_status text;
  v_renderer_job_id text;
  v_duplicate_rejected boolean := false;
BEGIN
  SELECT public.autopolis_enqueue_video_render(
    91,
    '00000000-0000-4000-8000-000000000091'::uuid,
    'external',
    jsonb_build_object(
      'job_id', '00000000-0000-4000-8000-000000000091',
      'task_id', 91,
      'job_created_at', 1796140800,
      'payload', jsonb_build_object(
        'task_id', 91,
        'callback_url', 'https://autopolis.example/api/video-render-callback',
        'private_test', false
      )
    )
  ) INTO v_message_id;

  SELECT status, renderer_job_id INTO v_status, v_renderer_job_id
    FROM public.video_render_jobs WHERE task_id = 91;
  IF v_status <> 'submitted' OR v_renderer_job_id <> '00000000-0000-4000-8000-000000000091' THEN
    RAISE EXCEPTION 'enqueue did not atomically register the render row';
  END IF;

  SELECT * INTO v_message FROM public.autopolis_claim_video_render(60, 1);
  IF NOT FOUND OR v_message.msg_id <> v_message_id THEN
    RAISE EXCEPTION 'claimed message ID did not match the enqueue result';
  END IF;
  IF v_message.message->>'job_id' <> '00000000-0000-4000-8000-000000000091' THEN
    RAISE EXCEPTION 'claimed message payload was corrupted';
  END IF;

  IF NOT public.autopolis_heartbeat_video_render(v_message_id, 60) THEN
    RAISE EXCEPTION 'visibility lease heartbeat failed';
  END IF;
  IF NOT public.autopolis_ack_video_render(v_message_id) THEN
    RAISE EXCEPTION 'queue acknowledgement failed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.autopolis_claim_video_render(60, 1)) THEN
    RAISE EXCEPTION 'acknowledged message was delivered again';
  END IF;

  BEGIN
    PERFORM public.autopolis_enqueue_video_render(
      91,
      '00000000-0000-4000-8000-000000000091'::uuid,
      'external',
      jsonb_build_object(
        'job_id', '00000000-0000-4000-8000-000000000091',
        'task_id', 91,
        'job_created_at', 1796140800,
        'payload', jsonb_build_object(
          'task_id', 91,
          'callback_url', 'https://autopolis.example/api/video-render-callback',
          'private_test', false
        )
      )
    );
  EXCEPTION WHEN OTHERS THEN
    v_duplicate_rejected := true;
  END;
  IF NOT v_duplicate_rejected THEN
    RAISE EXCEPTION 'duplicate enqueue was not rejected';
  END IF;
END $$;
RESET ROLE;

SET ROLE anon;
DO $$
BEGIN
  BEGIN
    PERFORM * FROM public.autopolis_claim_video_render(60, 1);
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN;
  END;
  RAISE EXCEPTION 'anon unexpectedly executed the internal queue RPC';
END $$;
RESET ROLE;
