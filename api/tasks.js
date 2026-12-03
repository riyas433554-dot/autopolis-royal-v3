import supabase from './db-client.js';
import { normalizeReferenceUrl } from './video-renderer.js';
import { canPassMediaTask, requiresPreviewReview } from './media-acceptance.js';

function isOwner(req) {
  const token = process.env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '';
  return Boolean(token && req.headers?.authorization === 'Bearer ' + token);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    if (req.method === 'GET') {
      const { data, error } = await supabase.from('tasks').select('*').order('id', { ascending: false });
      if (error) throw error;
      return res.status(200).json(data);
    }
    if (req.method === 'POST') {
      const body = req.body || {};
      if ((body.youtube_account_id || body.reference_url) && !isOwner(req)) return res.status(401).json({ error: 'Owner lifecycle token required to configure video publishing' });
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim().slice(0, 12000) : '';
      let building_slug = typeof body.building_slug === 'string' ? body.building_slug : '';
      const agent_name = typeof body.agent_name === 'string' ? body.agent_name : '';
      const priority = ['low', 'medium', 'high', 'critical'].includes(body.priority) ? body.priority : 'medium';
      const deliverableTypes = ['app', 'website', 'automation', 'game', 'ad', 'video', 'reel', 'anime', 'movie', 'proposal', 'report', 'design', 'code', 'other', 'audio', 'blender', 'vfx', 'cgi', '3d'];
      const deliverable_type = deliverableTypes.includes(body.deliverable_type) ? body.deliverable_type : 'report';
      const youtube_account_id = typeof body.youtube_account_id === 'string' ? body.youtube_account_id.trim() : '';
      let reference_url = null;
      try { reference_url = normalizeReferenceUrl(body.reference_url); }
      catch (referenceError) { return res.status(400).json({ error: String(referenceError?.message || referenceError) }); }
      if (youtube_account_id) {
        const { data: account, error: accountError } = await supabase.from('connected_accounts')
          .select('account_id,status').eq('provider', 'youtube').eq('account_id', youtube_account_id).maybeSingle();
        if (accountError) throw accountError;
        if (!account || account.status !== 'connected') return res.status(400).json({ error: 'Selected YouTube account is not connected' });
      }
      const company_id = body.company_id === null || body.company_id === undefined || body.company_id === ''
        ? null : Number(body.company_id);
      const assigned_agent_id = body.assigned_agent_id === null || body.assigned_agent_id === undefined || body.assigned_agent_id === ''
        ? null : Number(body.assigned_agent_id);
      if (!title) return res.status(400).json({ error: 'title required' });
      if (company_id !== null && (!Number.isInteger(company_id) || company_id <= 0)) {
        return res.status(400).json({ error: 'company_id must be a positive integer' });
      }
      if (assigned_agent_id !== null && (!Number.isInteger(assigned_agent_id) || assigned_agent_id <= 0)) {
        return res.status(400).json({ error: 'assigned_agent_id must be a positive integer' });
      }
      if (company_id !== null) {
        const { data: company, error: companyError } = await supabase
          .from('companies').select('id,building_slug').eq('id', company_id).maybeSingle();
        if (companyError) throw companyError;
        if (!company) return res.status(404).json({ error: 'Company not found' });
        building_slug = company.building_slug || building_slug;
      }
      let assignedAgentName = agent_name || 'Unassigned';
      if (assigned_agent_id !== null) {
        const { data: assignedAgent, error: agentError } = await supabase
          .from('agents').select('id,name').eq('id', assigned_agent_id).maybeSingle();
        if (agentError) throw agentError;
        if (!assignedAgent) return res.status(404).json({ error: 'Assigned agent not found' });
        assignedAgentName = assignedAgent.name || assignedAgentName;
      }
      const { data, error } = await supabase.from('tasks').insert({
        title,
        description,
        building_slug: building_slug || 'operations-tower',
        agent_name: assignedAgentName,
        priority,
        company_id,
        assigned_agent_id,
        deliverable_type,
        youtube_account_id: youtube_account_id || null,
        reference_url,
        status: 'queued',
        progress: 0
      }).select().single();
      if (error) throw error;
      return res.status(201).json(data);
    }
    if (req.method === 'PUT') {
      const body = req.body || {};
      const { id, status, progress, agent_name } = body;
      if ((Object.hasOwn(body, 'youtube_account_id') || Object.hasOwn(body, 'reference_url')) && !isOwner(req)) {
        return res.status(401).json({ error: 'Owner lifecycle token required to configure video publishing' });
      }
      const patch = {};
      if (status === 'done') {
        const { data: existingTask, error: existingTaskError } = await supabase.from('tasks')
          .select('*').eq('id', id).maybeSingle();
        if (existingTaskError) throw existingTaskError;
        if (!existingTask) return res.status(404).json({ error: 'Task not found' });
        if (requiresPreviewReview(existingTask)) {
          if (!isOwner(req)) return res.status(401).json({ error: 'Owner lifecycle token required to pass a media preview' });
          if (req.body?.acceptance_action !== 'pass_after_preview') {
            return res.status(409).json({ error: 'Media tasks can only pass after the owner reviews the actual preview.' });
          }
          let renderJob = null;
          if (['video','reel','anime','movie'].includes(String(existingTask.deliverable_type || '').toLowerCase())) {
            const { data, error: renderJobError } = await supabase.from('video_render_jobs')
              .select('status,provider_url,provider_video_id,published_at')
              .eq('task_id', id).maybeSingle();
            if (renderJobError) throw renderJobError;
            renderJob = data;
          }
          const decision = canPassMediaTask(existingTask, renderJob);
          if (!decision.allowed) return res.status(409).json({ error: decision.reason });
          patch.progress = 100;
        }
      }
      if (status !== undefined) patch.status = status;
      if (progress !== undefined) patch.progress = progress;
      if (agent_name !== undefined) patch.agent_name = agent_name;
      if (Object.hasOwn(req.body || {}, 'youtube_account_id')) {
        const accountId = typeof req.body.youtube_account_id === 'string' ? req.body.youtube_account_id.trim() : '';
        if (accountId) {
          const { data: account, error: accountError } = await supabase.from('connected_accounts')
            .select('account_id,status').eq('provider', 'youtube').eq('account_id', accountId).maybeSingle();
          if (accountError) throw accountError;
          if (!account || account.status !== 'connected') return res.status(400).json({ error: 'Selected YouTube account is not connected' });
        }
        patch.youtube_account_id = accountId || null;
      }
      if (Object.hasOwn(req.body || {}, 'reference_url')) {
        try { patch.reference_url = normalizeReferenceUrl(req.body.reference_url); }
        catch (referenceError) { return res.status(400).json({ error: String(referenceError?.message || referenceError) }); }
      }
      if (status === 'queued') {
        patch.progress = 0;
        patch.error = null;
        patch.started_at = null;
        patch.completed_at = null;
        patch.claimed_agent_id = null;
        patch.lease_expires_at = null;
        patch.lease_token = null;
      }
      if (status === 'queued') {
        const { data, error } = await supabase.rpc('requeue_task_and_invalidate_handoffs', {
          p_task_id: Number(id),
          p_patch: patch,
        });
        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Task not found' });
        return res.status(200).json(data);
      }
      const { data, error } = await supabase.from('tasks').update(patch).eq('id', id).select().single();
      if (error) throw error;
      return res.status(200).json(data);
    }
    if (req.method === 'DELETE') {
      const { id } = req.body;
      const { error } = await supabase.from('tasks').delete().eq('id', id);
      if (error) throw error;
      return res.status(200).json({ ok: true });
    }
    res.status(405).json({ error: 'Method not allowed' });
  } catch (err) { console.error('API error:', err); res.status(500).json({ error: err.message }); }
}
