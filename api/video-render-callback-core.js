import { validateVideoDuration, validateRendererQcReport, classifyVideoRenderCallback, getRenderCallbackReplayDisposition } from './video-renderer.js';

function isRenderer(req, env) {
  const token = env.VIDEO_RENDERER_CALLBACK_TOKEN;
  return Boolean(token && req.headers?.authorization === 'Bearer ' + token);
}

function safeMediaUrl(value, env) {
  let url;
  try { url = new URL(value); } catch { throw new Error('video_url must be a valid HTTPS URL'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('video_url must be credential-free HTTPS');
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const hosts = new Set([
    ...(supabaseUrl ? [new URL(supabaseUrl).hostname] : []),
    ...(env.AUTOPOLIS_MEDIA_HOSTS || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean),
  ]);
  if (!hosts.has(url.hostname.toLowerCase())) throw new Error('video_url host is not on the media allowlist');
  return url.toString();
}

export function createVideoRenderCallbackHandler({ supabaseClient, env = process.env, logger = console } = {}) {
  if (!supabaseClient || typeof supabaseClient.from !== 'function') throw new TypeError('supabaseClient with from() is required');
  return async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!isRenderer(req, env)) return res.status(401).json({ error: 'Renderer callback token required' });

  const providerJobId = String(req.body?.job_id || '').trim().slice(0, 160);
  if (!providerJobId) return res.status(400).json({ error: 'job_id is required' });
  try {
    let { data: job, error: jobError } = await supabaseClient.from('video_render_jobs')
      .select('*').eq('renderer_job_id', providerJobId).maybeSingle();
    if (jobError) throw jobError;

    // The worker may finish before /api/video-render-retry saves renderer_job_id.
    // Match the exact API dispatch marker for current workers; retain the coarse
    // worker-created timestamp check only for callbacks from older worker versions.
    if (!job) {
      const callbackTaskId = Number(req.body?.task_id);
      const callbackCreatedAt = Number(req.body?.job_created_at);
      if (!Number.isSafeInteger(callbackTaskId) || callbackTaskId <= 0 ||
          !Number.isSafeInteger(callbackCreatedAt) || callbackCreatedAt <= 0) {
        return res.status(404).json({ error: 'Render job not found' });
      }
      const fallback = await supabaseClient.from('video_render_jobs').select('*')
        .eq('task_id', callbackTaskId).in('status', ['submitting', 'failed'])
        .is('renderer_job_id', null).maybeSingle();
      if (fallback.error) throw fallback.error;
      const candidate = fallback.data;
      const dispatchStartedAt = Date.parse(candidate?.updated_at || candidate?.created_at || '');
      const callbackDispatchStartedAtMs = Number(req.body?.dispatch_started_at_ms);
      const hasExactDispatchMarker = Number.isSafeInteger(callbackDispatchStartedAtMs) &&
        callbackDispatchStartedAtMs > 0;
      const staleCallback = hasExactDispatchMarker
        ? callbackDispatchStartedAtMs !== dispatchStartedAt
        : callbackCreatedAt < Math.floor(dispatchStartedAt / 1000);
      if (!candidate || !Number.isFinite(dispatchStartedAt) || staleCallback) {
        return res.status(404).json({ error: 'Render job not found' });
      }
      if (String(req.body?.provider || '').trim() !== String(candidate.provider || 'external')) {
        return res.status(400).json({ error: 'Callback provider mismatch' });
      }
      const claim = await supabaseClient.from('video_render_jobs').update({
        renderer_job_id: providerJobId,
        updated_at: new Date().toISOString(),
      }).eq('id', candidate.id).in('status', ['submitting', 'failed'])
        .is('renderer_job_id', null).select('id').maybeSingle();
      if (claim.error) throw claim.error;
      if (!claim.data) return res.status(202).json({ ok: true, status: 'already_processing' });
      job = { ...candidate, renderer_job_id: providerJobId };
    }

    const privateJob = String(job.provider || '').trim() === 'private_test';
    const callbackTaskId = Number(req.body?.task_id);
    const callbackProvider = String(req.body?.provider || '').trim();
    if (privateJob) {
      if (!Number.isSafeInteger(callbackTaskId) || callbackTaskId !== Number(job.task_id)) return res.status(400).json({ error: 'Private callback task_id mismatch' });
      if (callbackProvider !== 'private_test') return res.status(400).json({ error: 'Private callback provider mismatch' });
      if (req.body?.private_test !== true) return res.status(400).json({ error: 'Private callback marker is required' });
      const callbackHash = String(req.body?.artifact_sha256 || '').toLowerCase();
      const reportHash = String(req.body?.qc_report?.artifact_sha256 || '').toLowerCase();
      if (!callbackHash || callbackHash !== reportHash) return res.status(400).json({ error: 'Private callback artifact hash mismatch' });
    } else {
      if (req.body?.task_id !== undefined && Number(req.body.task_id) !== Number(job.task_id)) return res.status(400).json({ error: 'Callback task_id mismatch' });
      if (req.body?.provider !== undefined && callbackProvider !== String(job.provider || 'external')) return res.status(400).json({ error: 'Callback provider mismatch' });
      if (req.body?.private_test === true || callbackProvider === 'private_test') return res.status(400).json({ error: 'Private callback marker/provider does not match render job' });
      if (req.body?.artifact_sha256 !== undefined && String(req.body.artifact_sha256).toLowerCase() !== String(req.body?.qc_report?.artifact_sha256 || '').toLowerCase()) return res.status(400).json({ error: 'Callback artifact hash mismatch' });
    }

    const replayDisposition = getRenderCallbackReplayDisposition(job.status, job.provider);
    if (replayDisposition === 'already_published') return res.status(200).json({ ok: true, already_published: true, video_url: job.provider_url });
    if (replayDisposition === 'already_processing') return res.status(202).json({ ok: true, status: 'publishing', message: 'YouTube upload is already in progress' });

    if (req.body?.qc_passed !== true) {
      const failure = String(req.body?.error || 'Renderer reported a failed render/QC').slice(0, 500);
      const { error: failedError } = await supabaseClient.from('video_render_jobs').update({
        status: 'failed',
        qc_passed: false,
        error: failure,
        updated_at: new Date().toISOString(),
      }).eq('id', job.id);
      if (failedError) throw failedError;
      return res.status(200).json({ ok: true, status: 'failed', error: failure });
    }

    let videoUrl;
    try { videoUrl = safeMediaUrl(req.body?.video_url, env); }
    catch (error) { return res.status(400).json({ error: error.message }); }

    const { data: task, error: taskError } = await supabaseClient.from('tasks')
      .select('id,title,description,status,deliverable_type,result').eq('id', job.task_id).maybeSingle();
    if (taskError) throw taskError;
    if (!task || task.status !== 'done') {
      const message = 'Task is no longer eligible for public render finalization';
      await supabaseClient.from('video_render_jobs').update({ status: 'failed', qc_passed: false, error: message, updated_at: new Date().toISOString() }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'failed', error: message });
    }

    const callbackMode = classifyVideoRenderCallback({ task, provider: job.provider });
    if (callbackMode.mode === 'reject') {
      const message = callbackMode.error;
      await supabaseClient.from('video_render_jobs').update({
        status: 'failed', qc_passed: false, error: message, updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('status', job.status);
      return res.status(200).json({ ok: true, status: 'failed', error: message });
    }
    const durationError = validateVideoDuration(task.description, req.body?.qc_report);
    if (durationError) {
      await supabaseClient.from('video_render_jobs').update({ status: 'failed', qc_passed: false, error: durationError, updated_at: new Date().toISOString() }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'failed', error: durationError });
    }

    const narrationTolerance = Number(env.VIDEO_QC_MAX_UNNARRATED_SECONDS || 3);
    const qcError = validateRendererQcReport(req.body?.qc_report, narrationTolerance, { requireArtifactHash: callbackMode.mode === 'private_test' });
    if (qcError) {
      await supabaseClient.from('video_render_jobs').update({
        status: 'failed', qc_passed: false, error: qcError, updated_at: new Date().toISOString(),
      }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'failed', error: qcError });
    }

    if (callbackMode.mode === 'private_test') {
      const report = { ...(req.body?.qc_report || {}), private_test: true };
      const { data: privateClaim, error: privateReadyError } = await supabaseClient.from('video_render_jobs').update({
        status: 'ready', video_url: videoUrl, qc_passed: true, qc_report: report,
        rendered_at: new Date().toISOString(), updated_at: new Date().toISOString(), error: null,
      }).eq('id', job.id).eq('status', job.status).select('id').maybeSingle();
      if (privateReadyError) throw privateReadyError;
      if (!privateClaim) {
        return res.status(202).json({ ok: true, status: 'already_processing', private_test: true });
      }
      return res.status(200).json({ ok: true, status: 'ready', private_test: true, video_url: videoUrl });
    }

    const { data: readyJob, error: readyError } = await supabaseClient.from('video_render_jobs').update({
      status: 'ready',
      video_url: videoUrl,
      qc_passed: true,
      qc_report: req.body?.qc_report && typeof req.body.qc_report === 'object' ? req.body.qc_report : {},
      rendered_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      error: null,
    }).eq('id', job.id).eq('status', job.status).select('id').maybeSingle();
    if (readyError) throw readyError;
    if (!readyJob) return res.status(202).json({ ok: true, status: 'already_processing' });

    // Rendering and QC never imply publication approval. The owner must review
    // the ready artifact and explicitly call the owner-gated YouTube publisher.
    return res.status(200).json({
      ok: true,
      status: 'ready',
      review_required: true,
      video_url: videoUrl,
      artifact_sha256: req.body?.artifact_sha256 || req.body?.qc_report?.artifact_sha256 || null,
    });
  } catch (error) {
    logger.error('Video render callback failed:', String(error?.message || error).slice(0, 500));
    return res.status(500).json({ error: 'Could not finalize video render callback' });
  }
  };
}
