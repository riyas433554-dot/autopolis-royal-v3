import supabase from './db-client.js';
import youtubePublishHandler from './youtube-publish.js';
import { extractYoutubeDescription, extractYoutubeTitle, validateVideoDuration } from './video-renderer.js';
import { getPublishPolicy } from './publish-policy.js';
import { evaluateContentGate } from './content-gate.js';

function isRenderer(req) {
  const token = process.env.VIDEO_RENDERER_CALLBACK_TOKEN;
  return Boolean(token && req.headers?.authorization === 'Bearer ' + token);
}

async function markTaskAwaitingReview(taskId, publicUrl) {
  const { data: task, error: taskError } = await supabase.from('tasks')
    .select('id,status,result,progress').eq('id', taskId).maybeSingle();
  if (taskError) throw taskError;
  if (!task) throw new Error('Published video task was not found');
  const url = String(publicUrl || '').trim();
  if (!url) throw new Error('YouTube publisher did not return a public watch URL');
  const existing = String(task.result || '');
  const previewMarker = 'AUTOPOLIS_PREVIEW:video|' + url;
  const publicMarker = 'AUTOPOLIS_PUBLIC_YOUTUBE:' + url;
  if (task.status === 'done' && existing.includes(publicMarker)) return;
  const nextResult = existing.includes(publicMarker) ? existing : [existing, previewMarker, publicMarker].filter(Boolean).join(String.fromCharCode(10) + String.fromCharCode(10));
  const { error } = await supabase.from('tasks').update({
    status: 'awaiting_review',
    progress: 95,
    result: nextResult,
    error: null,
  }).eq('id', taskId);
  if (error) throw error;
}

function safeMediaUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('video_url must be a valid HTTPS URL'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('video_url must be credential-free HTTPS');
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const hosts = new Set([
    ...(supabaseUrl ? [new URL(supabaseUrl).hostname] : []),
    ...(process.env.AUTOPOLIS_MEDIA_HOSTS || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean),
  ]);
  if (!hosts.has(url.hostname.toLowerCase())) throw new Error('video_url host is not on the media allowlist');
  return url.toString();
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!isRenderer(req)) return res.status(401).json({ error: 'Renderer callback token required' });

  const providerJobId = String(req.body?.job_id || '').trim().slice(0, 160);
  if (!providerJobId) return res.status(400).json({ error: 'job_id is required' });
  try {
    const { data: job, error: jobError } = await supabase.from('video_render_jobs')
      .select('*').eq('renderer_job_id', providerJobId).maybeSingle();
    if (jobError) throw jobError;
    if (!job) return res.status(404).json({ error: 'Render job not found' });
    if (job.status === 'published') {
      await markTaskAwaitingReview(job.task_id, job.provider_url);
      return res.status(200).json({ ok: true, already_published: true, video_url: job.provider_url });
    }
    if (job.status === 'publishing') return res.status(202).json({ ok: true, status: 'publishing', message: 'YouTube upload is already in progress' });

    if (req.body?.qc_passed !== true) {
      const failure = String(req.body?.error || 'Renderer reported a failed render/QC').slice(0, 500);
      const { error: failedError } = await supabase.from('video_render_jobs').update({
        status: 'failed',
        qc_passed: false,
        error: failure,
        updated_at: new Date().toISOString(),
      }).eq('id', job.id);
      if (failedError) throw failedError;
      await supabase.from('tasks').update({ error: failure }).eq('id', job.task_id).eq('status', 'awaiting_preview');
      return res.status(200).json({ ok: true, status: 'failed', error: failure });
    }

    let videoUrl;
    try { videoUrl = safeMediaUrl(req.body?.video_url); }
    catch (error) { return res.status(400).json({ error: error.message }); }

    const { data: task, error: taskError } = await supabase.from('tasks')
      .select('id,title,description,status,deliverable_type,result').eq('id', job.task_id).maybeSingle();
    if (taskError) throw taskError;
    const isPrivateTest = String(job.provider || '') === 'private_test';
    if (!task || !(isPrivateTest ? ['done', 'awaiting_preview'].includes(task.status) : ['awaiting_preview', 'done'].includes(task.status))) {
      const message = 'Task is no longer eligible for public render finalization';
      await supabase.from('video_render_jobs').update({ status: 'failed', qc_passed: false, error: message, updated_at: new Date().toISOString() }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'failed', error: message });
    }
    const durationError = validateVideoDuration(task.description, req.body?.qc_report);
    if (durationError) {
      await supabase.from('video_render_jobs').update({ status: 'failed', qc_passed: false, error: durationError, updated_at: new Date().toISOString() }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'failed', error: durationError });
    }

    // Private validation renders must never enter the YouTube publication path.
    if (String(job.provider || '') === 'private_test') {
      if (Number(req.body?.task_id) !== Number(job.task_id) ||
          String(req.body?.provider || '') !== 'private_test' || req.body?.private_test !== true) {
        return res.status(400).json({ error: 'Private render callback markers do not match the job' });
      }
      const artifactHash = String(req.body?.artifact_sha256 || '').toLowerCase();
      const reportHash = String(req.body?.qc_report?.artifact_sha256 || '').toLowerCase();
      if (!artifactHash || artifactHash !== reportHash) {
        return res.status(400).json({ error: 'Private render artifact hash mismatch' });
      }
      const { data: claimed, error: privateReadyError } = await supabase.from('video_render_jobs').update({
        status: 'ready', video_url: videoUrl, qc_passed: true,
        qc_report: { ...(req.body?.qc_report || {}), private_test: true },
        rendered_at: new Date().toISOString(), updated_at: new Date().toISOString(), error: null,
      }).eq('id', job.id).eq('status', job.status).select('id').maybeSingle();
      if (privateReadyError) throw privateReadyError;
      if (!claimed) return res.status(202).json({ ok: true, status: 'already_processing', private_test: true });
      return res.status(200).json({ ok: true, status: 'ready', private_test: true, video_url: videoUrl });
    }

    // Content + diversity analysis is mandatory; technical MP4 QC is not enough.
    const suppliedCandidate = req.body?.content_candidate;
    if (!suppliedCandidate || typeof suppliedCandidate !== 'object') {
      const message = 'Content Gate rejected: renderer did not provide measured content-analysis evidence';
      await supabase.from('video_render_jobs').update({
        status: 'failed', qc_passed: false, error: message,
        qc_report: { ...(req.body?.qc_report || {}), content_gate: { passed: false, reasons: [{ code: 'missing_content_candidate' }] } },
        updated_at: new Date().toISOString(),
      }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'rejected', gate: 'content', error: message });
    }

    const { data: recentJobs, error: historyError } = await supabase.from('video_render_jobs')
      .select('task_id,qc_report,created_at,status').in('status', ['ready', 'published'])
      .order('created_at', { ascending: false }).limit(20);
    if (historyError) throw historyError;
    const acceptedHistoryJobs = (recentJobs || []).filter(row => row.qc_report?.private_test !== true);
    const recentTaskIds = [...new Set(acceptedHistoryJobs.map(row => Number(row.task_id)).filter(Number.isFinite))];
    let recentTasks = [];
    if (recentTaskIds.length) {
      const { data, error } = await supabase.from('tasks').select('id,title,result,created_at').in('id', recentTaskIds);
      if (error) throw error;
      recentTasks = data || [];
    }
    const taskById = new Map(recentTasks.map(row => [Number(row.id), row]));
    const history = acceptedHistoryJobs.map(row => {
      const priorTask = taskById.get(Number(row.task_id)) || {};
      const stored = row.qc_report?.content_candidate || {};
      const resultText = String(priorTask.result || '');
      const scriptMatch = resultText.match(/## Voiceover Script\\s*([\\s\\S]*?)(?:\\n## |AUTOPOLIS_|$)/i);
      return {
        ...stored,
        videoId: row.task_id,
        createdAt: row.created_at,
        title: stored.title || priorTask.title || '',
        script: stored.script || (scriptMatch ? scriptMatch[1] : resultText),
        captions: stored.captions || (scriptMatch ? scriptMatch[1] : ''),
      };
    });
    const candidate = {
      ...suppliedCandidate,
      title: String(suppliedCandidate.title || task.title || ''),
      script: String(suppliedCandidate.script || ''),
    };
    const contentGate = evaluateContentGate(candidate, history);
    if (!contentGate.passed) {
      const message = 'Content/Diversity Gate rejected: ' + contentGate.reasons.map(reason => reason.code).join(', ');
      await supabase.from('video_render_jobs').update({
        status: 'failed', qc_passed: false, error: message,
        qc_report: { ...(req.body?.qc_report || {}), content_candidate: candidate, content_gate: contentGate },
        updated_at: new Date().toISOString(),
      }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'rejected', gate: 'content_and_diversity', reasons: contentGate.reasons });
    }

    // Fail closed: QC-passed media becomes a draft unless public auto-publishing is explicitly enabled.
    // Owner-approved private/unlisted upload is handled by a separate gated workflow, not this callback.
    const publishPolicy = getPublishPolicy(process.env);
    if (!publishPolicy.allowed) {
      const freezeReason = 'PUBLISHING FREEZE: draft-only; owner review and separate release flow required (' + publishPolicy.reason + ')';
      const { error: draftError } = await supabase.from('video_render_jobs').update({
        status: 'ready', video_url: videoUrl, qc_passed: true,
        qc_report: { ...(req.body?.qc_report || {}), content_candidate: candidate, content_gate: contentGate, publish_mode: publishPolicy.mode, auto_publish: publishPolicy.autoPublish },
        rendered_at: new Date().toISOString(), updated_at: new Date().toISOString(), error: freezeReason,
      }).eq('id', job.id);
      if (draftError) throw draftError;
      return res.status(200).json({ ok: true, status: 'ready', publish_blocked: publishPolicy.reason, video_url: videoUrl });
    }

    const selectedAccountId = String(job.youtube_account_id || '').trim();
    if (!selectedAccountId) {
      const message = 'QC passed; no YouTube account was explicitly selected for this render';
      await supabase.from('video_render_jobs').update({
        status: 'ready', video_url: videoUrl, qc_passed: true,
        qc_report: req.body?.qc_report && typeof req.body.qc_report === 'object' ? req.body.qc_report : {},
        rendered_at: new Date().toISOString(), updated_at: new Date().toISOString(), error: message,
      }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'ready', publish_blocked: 'account_not_selected', video_url: videoUrl });
    }
    const { data: account, error: accountError } = await supabase.from('connected_accounts')
      .select('account_id,account_name').eq('provider', 'youtube').eq('account_id', selectedAccountId).eq('status', 'connected').maybeSingle();
    if (accountError) throw accountError;
    if (!account) {
      const message = 'QC passed; selected YouTube account is no longer connected';
      await supabase.from('video_render_jobs').update({
        status: 'ready', video_url: videoUrl, qc_passed: true,
        qc_report: req.body?.qc_report && typeof req.body.qc_report === 'object' ? req.body.qc_report : {},
        rendered_at: new Date().toISOString(), updated_at: new Date().toISOString(), error: message,
      }).eq('id', job.id);
      return res.status(200).json({ ok: true, status: 'ready', publish_blocked: 'account_disconnected', video_url: videoUrl });
    }

    const { error: readyError } = await supabase.from('video_render_jobs').update({
      status: account ? 'publishing' : 'ready',
      video_url: videoUrl,
      qc_passed: true,
      qc_report: req.body?.qc_report && typeof req.body.qc_report === 'object' ? req.body.qc_report : {},
      rendered_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      error: account ? null : 'QC passed; no connected YouTube account found',
    }).eq('id', job.id);
    if (readyError) throw readyError;
    if (!account) return res.status(200).json({ ok: true, status: 'ready', video_url: videoUrl });

    const ownerToken = process.env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '';
    let uploadResult;
    let uploadStatus = 500;
    const uploadRes = {
      status(code) { uploadStatus = code; return this; },
      json(data) { uploadResult = data; return this; },
      setHeader() {},
      end() {},
    };
    await youtubePublishHandler({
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
      await supabase.from('video_render_jobs').update({
        status: 'ready', error: message, updated_at: new Date().toISOString(),
      }).eq('id', job.id);
      await supabase.from('tasks').update({ error: message }).eq('id', job.task_id).eq('status', 'awaiting_preview');
      return res.status(200).json({ ok: true, status: 'ready', upload_error: message, video_url: videoUrl });
    }

    const published = uploadResult.job;
    const { error: publishedError } = await supabase.from('video_render_jobs').update({
      status: 'published',
      provider_video_id: published?.provider_video_id || null,
      provider_url: published?.provider_url || null,
      published_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      error: null,
    }).eq('id', job.id);
    if (publishedError) throw publishedError;
    await markTaskAwaitingReview(job.task_id, published?.provider_url || videoUrl);
    return res.status(200).json({ ok: true, status: 'published', video_url: published?.provider_url || null });
  } catch (error) {
    console.error('Video render callback failed:', String(error?.message || error).slice(0, 500));
    return res.status(500).json({ error: 'Could not finalize video render callback' });
  }
}
