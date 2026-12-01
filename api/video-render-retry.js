import { randomUUID } from 'node:crypto';
import supabase from './db-client.js';
import { buildVideoRenderPayload, dispatchVideoRender } from './video-renderer.js';

function isOwner(req) {
  const token = process.env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN;
  return Boolean(req.ownerAuthenticated || (token && req.headers?.authorization === 'Bearer ' + token));
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!isOwner(req)) return res.status(401).json({ error: 'Owner token required' });

  const taskId = Number(req.body?.task_id);
  if (!Number.isInteger(taskId) || taskId <= 0) return res.status(400).json({ error: 'Valid task_id is required' });
  const useDurableQueue = process.env.VIDEO_RENDER_PGMQ_ENABLED === 'true';
  if (!process.env.VIDEO_RENDERER_TOKEN || !process.env.AUTOPOLIS_PUBLIC_URL ||
      (!useDurableQueue && !process.env.VIDEO_RENDERER_URL)) {
    return res.status(503).json({ error: 'Video renderer is not configured' });
  }

  let renderRowId = null;
  try {
    const { data: task, error: taskError } = await supabase.from('tasks')
      .select('id,title,description,status,deliverable_type,result').eq('id', taskId).maybeSingle();
    if (taskError) throw taskError;
    if (!task) return res.status(404).json({ error: 'Task not found' });
    if (task.status !== 'done') return res.status(409).json({ error: 'Task must be done before video render retry' });
    if (!['video', 'reel', 'anime', 'movie'].includes(String(task.deliverable_type || '').toLowerCase())) {
      return res.status(409).json({ error: 'Task is not a video deliverable' });
    }
    const script = typeof task.result === 'string' ? task.result : JSON.stringify(task.result || '');
    if (!script.trim()) return res.status(409).json({ error: 'Task has no saved script/output to render' });

    const { data: existing, error: existingError } = await supabase.from('video_render_jobs')
      .select('*').eq('task_id', taskId).maybeSingle();
    if (existingError) throw existingError;
    if (existing?.status === 'published') {
      return res.status(200).json({ ok: true, status: 'published', video_url: existing.provider_url });
    }
    if (existing?.status === 'publishing') {
      return res.status(202).json({ ok: true, status: 'publishing', message: 'YouTube upload is already in progress' });
    }
    if (existing && ['submitting', 'submitted', 'rendering'].includes(existing.status)) {
      return res.status(202).json({
        ok: true, status: existing.status, job_id: existing.renderer_job_id || null,
        message: 'A render attempt is already in progress',
      });
    }

    let row = existing;
    if (!row) {
      const { data: inserted, error: insertError } = await supabase.from('video_render_jobs')
        .insert({ task_id: taskId, provider: 'external', status: 'submitting', updated_at: new Date().toISOString() })
        .select('*').single();
      if (insertError) throw insertError;
      row = inserted;
      renderRowId = row.id;
    } else {
      const { data: claimed, error: claimError } = await supabase.from('video_render_jobs')
        .update({
          status: 'submitting', renderer_job_id: null, error: null, updated_at: new Date().toISOString(),
        })
        .eq('id', row.id).in('status', ['queued', 'failed', 'ready'])
        .select('id').maybeSingle();
      if (claimError) throw claimError;
      if (!claimed) {
        const { data: latest, error: latestError } = await supabase.from('video_render_jobs')
          .select('status,renderer_job_id,provider_url').eq('id', row.id).maybeSingle();
        if (latestError) throw latestError;
        return res.status(202).json({
          ok: true, status: latest?.status || 'submitting', job_id: latest?.renderer_job_id || null,
          video_url: latest?.provider_url || null,
          message: 'Another request already claimed this render attempt',
        });
      }
      renderRowId = row.id;
    }

    const callbackUrl = new URL('/api/video-render-callback', process.env.AUTOPOLIS_PUBLIC_URL).toString();
    let jobId;
    let dispatchedStatus = 'submitted';
    let queueType = 'legacy';
    if (useDurableQueue) {
      const payload = buildVideoRenderPayload({
        task, result: script, callbackUrl,
        profile: process.env.VIDEO_RENDER_PROFILE,
        resolution: task.video_resolution || task.resolution || process.env.VIDEO_RENDER_RESOLUTION,
      });
      jobId = randomUUID();
      const jobCreatedAt = Math.floor(Date.now() / 1000);
      const provider = payload.private_test ? 'private_test' : 'external';
      const queueMessage = {
        job_id: jobId,
        task_id: taskId,
        job_created_at: jobCreatedAt,
        payload,
      };
      const { error: enqueueError } = await supabase.rpc('autopolis_enqueue_video_render', {
        p_task_id: taskId,
        p_job_id: jobId,
        p_provider: provider,
        p_message: queueMessage,
      });
      if (enqueueError) throw enqueueError;
      queueType = 'durable';
    } else {
      const dispatchStartedAtMs = Date.now();
      const { data: marked, error: markerError } = await supabase.from('video_render_jobs').update({
        updated_at: new Date(dispatchStartedAtMs).toISOString(),
      }).eq('id', row.id).eq('status', 'submitting').is('renderer_job_id', null)
        .select('id').maybeSingle();
      if (markerError) throw markerError;
      if (!marked) throw new Error('Render submission was claimed by another request');
      const dispatched = await dispatchVideoRender({
        task, result: script, callbackUrl, dispatchStartedAtMs,
      });
      jobId = dispatched.job_id;
      dispatchedStatus = dispatched.status;
      const update = {
        renderer_job_id: jobId,
        provider: dispatched.provider,
        updated_at: new Date().toISOString(),
      };
      if (dispatched.status !== 'done') {
        update.status = 'submitted';
        update.submitted_at = new Date().toISOString();
      }
      const { error: updateError } = await supabase.from('video_render_jobs').update(update)
        .eq('id', row.id).eq('status', 'submitting').is('renderer_job_id', null);
      if (updateError) throw updateError;
    }

    const { data: latest, error: latestError } = await supabase.from('video_render_jobs')
      .select('status,provider_url').eq('id', row.id).maybeSingle();
    if (latestError) throw latestError;
    return res.status(202).json({
      ok: true,
      status: latest?.status || dispatchedStatus,
      job_id: jobId,
      video_url: latest?.provider_url || null,
      queue: queueType,
    });
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    if (renderRowId) {
      await supabase.from('video_render_jobs').update({
        status: 'failed', error: message, updated_at: new Date().toISOString(),
      }).eq('id', renderRowId).eq('status', 'submitting').is('renderer_job_id', null);
    }
    console.error('Video render retry failed:', message);
    return res.status(503).json({ error: 'Could not enqueue video render job' });
  }
}
