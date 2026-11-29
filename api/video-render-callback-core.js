import { extractYoutubeDescription, extractYoutubeTitle, validateVideoDuration, validateRendererQcReport, classifyVideoRenderCallback, getRenderCallbackReplayDisposition } from './video-renderer.js';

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

export function createVideoRenderCallbackHandler({ supabaseClient, publishHandler, env = process.env, logger = console } = {}) {
  if (!supabaseClient || typeof supabaseClient.from !== 'function') throw new TypeError('supabaseClient with from() is required');
  if (typeof publishHandler !== 'function') throw new TypeError('publishHandler is required');
  return async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!isRenderer(req, env)) return res.status(401).json({ error: 'Renderer callback token required' });

  const providerJobId = String(req.body?.job_id || '').trim().slice(0, 160);
  if (!providerJobId) return res.status(400).json({ error: 'job_id is required' });
  try {
    const { data: job, error: jobError } = await supabaseClient.from('video_render_jobs')
      .select('*').eq('renderer_job_id', providerJobId).maybeSingle();
    if (jobError) throw jobError;
    if (!job) return res.status(404).json({ error: 'Render job not found' });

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

    const { data: publicClaim, error: claimError } = await supabaseClient.from('video_render_jobs').update({
      status: 'publishing', video_url: videoUrl, qc_passed: true,
      qc_report: req.body?.qc_report && typeof req.body.qc_report === 'object' ? req.body.qc_report : {},
      rendered_at: new Date().toISOString(), updated_at: new Date().toISOString(), error: null,
    }).eq('id', job.id).eq('status', job.status).select('id').maybeSingle();
    if (claimError) throw claimError;
    if (!publicClaim) {
      return res.status(202).json({ ok: true, status: 'already_processing' });
    }

    const { data: account, error: accountError } = await supabaseClient.from('connected_accounts')
      .select('account_id,account_name').eq('provider', 'youtube').eq('status', 'connected').limit(1).maybeSingle();
    if (accountError) throw accountError;
    if (!account) {
      const { error: readyError } = await supabaseClient.from('video_render_jobs').update({
        status: 'ready', error: 'QC passed; no connected YouTube account found', updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('status', 'publishing');
      if (readyError) throw readyError;
      return res.status(200).json({ ok: true, status: 'ready', video_url: videoUrl });
    }

    const ownerToken = env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '';
    let uploadResult;
    let uploadStatus = 500;
    const uploadRes = {
      status(code) { uploadStatus = code; return this; },
      json(data) { uploadResult = data; return this; },
      setHeader() {},
      end() {},
    };
    if (callbackMode.mode !== 'public') {
      throw new Error('Non-public render callback reached public publisher guard');
    }
    await publishHandler({
      method: 'POST',
      headers: { authorization: 'Bearer ' + ownerToken },
      body: {
        task_id: job.task_id,
        account_id: account.account_id,
        title: extractYoutubeTitle(task.result, task.title),
        description: extractYoutubeDescription(task.result, task.description || ''),
        video_url: videoUrl,
        privacy_status: 'public',
      },
    }, uploadRes);

    if (uploadStatus < 200 || uploadStatus >= 300 || uploadResult?.ok !== true) {
      const message = String(uploadResult?.error || 'YouTube publisher did not confirm upload').slice(0, 500);
      await supabaseClient.from('video_render_jobs').update({
        status: 'ready', error: message, updated_at: new Date().toISOString(),
      }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'ready', upload_error: message, video_url: videoUrl });
    }

    const published = uploadResult.job;
    const { error: publishedError } = await supabaseClient.from('video_render_jobs').update({
      status: 'published',
      provider_video_id: published?.provider_video_id || null,
      provider_url: published?.provider_url || null,
      published_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      error: null,
    }).eq('id', job.id);
    if (publishedError) throw publishedError;
    return res.status(200).json({ ok: true, status: 'published', video_url: published?.provider_url || null });
  } catch (error) {
    logger.error('Video render callback failed:', String(error?.message || error).slice(0, 500));
    return res.status(500).json({ error: 'Could not finalize video render callback' });
  }
  };
}
