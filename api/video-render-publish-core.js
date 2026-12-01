import { extractYoutubeDescription, extractYoutubeTitle } from './video-renderer.js';

function ownerAuthorized(req, env) {
  const token = env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN;
  return Boolean(req.ownerAuthenticated || (token && req.headers?.authorization === 'Bearer ' + token));
}

export function createVideoRenderPublishHandler({ supabaseClient, publishHandler, env = process.env, logger = console } = {}) {
  if (!supabaseClient || typeof supabaseClient.from !== 'function') throw new TypeError('supabaseClient with from() is required');
  if (typeof publishHandler !== 'function') throw new TypeError('publishHandler is required');
  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!ownerAuthorized(req, env)) return res.status(401).json({ error: 'Owner lifecycle token required' });

    const taskId = Number(req.body?.task_id);
    const accountId = String(req.body?.account_id || '').trim();
    const approvedHash = String(req.body?.artifact_sha256 || '').trim().toLowerCase();
    if (!Number.isSafeInteger(taskId) || taskId <= 0 || !accountId) {
      return res.status(400).json({ error: 'task_id and connected YouTube account_id are required' });
    }
    if (req.body?.review_confirmed !== true) {
      return res.status(409).json({ error: 'Explicit owner video review confirmation is required' });
    }
    if (!/^[a-f0-9]{64}$/.test(approvedHash)) {
      return res.status(400).json({ error: 'Reviewed artifact_sha256 must be a valid SHA-256 digest' });
    }

    try {
      const { data: job, error: jobError } = await supabaseClient.from('video_render_jobs')
        .select('*').eq('task_id', taskId).maybeSingle();
      if (jobError) throw jobError;
      if (!job) return res.status(404).json({ error: 'Render job not found' });
      if (job.provider === 'private_test' || job.qc_report?.private_test === true) {
        return res.status(403).json({ error: 'Private QC/test render cannot be published' });
      }
      if (job.status !== 'ready' || job.qc_passed !== true || !job.video_url) {
        return res.status(409).json({ error: 'Render must be ready with passing QC before owner review publish' });
      }
      const actualHash = String(job.qc_report?.artifact_sha256 || '').trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(actualHash) || actualHash !== approvedHash) {
        return res.status(409).json({ error: 'Reviewed artifact hash does not match the ready render artifact' });
      }

      const { data: task, error: taskError } = await supabaseClient.from('tasks')
        .select('id,title,description,status,deliverable_type,result').eq('id', taskId).maybeSingle();
      if (taskError) throw taskError;
      if (!task || task.status !== 'done' || !['video','reel','anime','movie'].includes(String(task.deliverable_type || '').toLowerCase())) {
        return res.status(409).json({ error: 'Task must be a completed video deliverable' });
      }
      const { data: account, error: accountError } = await supabaseClient.from('connected_accounts')
        .select('account_id,account_name,status').eq('provider','youtube').eq('account_id',accountId).maybeSingle();
      if (accountError) throw accountError;
      if (!account || account.status !== 'connected') return res.status(404).json({ error: 'Selected YouTube account is not connected' });

      const { data: claim, error: claimError } = await supabaseClient.from('video_render_jobs').update({
        status: 'publishing', updated_at: new Date().toISOString(), error: null,
      }).eq('id', job.id).eq('status', 'ready').select('id').maybeSingle();
      if (claimError) throw claimError;
      if (!claim) return res.status(409).json({ error: 'Another publisher claimed this reviewed render' });

      const uploadResponse = {
        statusCode: 500, body: null,
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        setHeader() {}, end() {},
      };
      try {
        await publishHandler({
          method: 'POST',
          headers: { authorization: 'Bearer ' + (env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '') },
          body: {
            task_id: taskId, account_id: accountId,
            title: extractYoutubeTitle(task.result, task.title),
            description: extractYoutubeDescription(task.result, task.description || ''),
            video_url: job.video_url, privacy_status: 'public',
          },
        }, uploadResponse);
        if (uploadResponse.statusCode < 200 || uploadResponse.statusCode >= 300 || uploadResponse.body?.ok !== true || uploadResponse.body?.job?.status !== 'published') {
          const message = String(uploadResponse.body?.error || 'YouTube publisher did not confirm public upload').slice(0, 500);
          await supabaseClient.from('video_render_jobs').update({ status: 'ready', error: message, updated_at: new Date().toISOString() }).eq('id', job.id).eq('status', 'publishing');
          return res.status(502).json({ ok: false, status: 'ready', error: message });
        }
        const published = uploadResponse.body.job;
        const { error: finishError } = await supabaseClient.from('video_render_jobs').update({
          status: 'published', provider_video_id: published.provider_video_id || null,
          provider_url: published.provider_url || null, published_at: new Date().toISOString(),
          updated_at: new Date().toISOString(), error: null,
        }).eq('id', job.id).eq('status', 'publishing');
        if (finishError) throw finishError;
        return res.status(200).json({ ok: true, status: 'published', video_url: published.provider_url || null });
      } catch (uploadError) {
        const message = String(uploadError?.message || uploadError).slice(0, 500);
        await supabaseClient.from('video_render_jobs').update({ status: 'ready', error: message, updated_at: new Date().toISOString() }).eq('id', job.id).eq('status', 'publishing');
        throw uploadError;
      }
    } catch (error) {
      logger.error('Owner-reviewed YouTube publish failed:', String(error?.message || error).slice(0, 500));
      return res.status(500).json({ error: 'Could not publish reviewed video' });
    }
  };
}
