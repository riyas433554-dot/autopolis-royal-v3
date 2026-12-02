import supabase from './db-client.js';
import { validateTaskGraph, validateArtifactEvidence } from './task-dependency-policy.js';

function isOwner(req) {
  const token = process.env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '';
  return Boolean(token && req.headers?.authorization === 'Bearer ' + token);
}

function cleanId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function jsonArray(value) {
  return Array.isArray(value) ? value : [];
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!isOwner(req)) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const body = req.body || {};
    const action = String(body.action || '');
    if (action === 'link') {
      const taskId = cleanId(body.task_id);
      const prerequisiteId = cleanId(body.depends_on_task_id);
      if (!taskId || !prerequisiteId || taskId === prerequisiteId) {
        return res.status(400).json({ error: 'task_id and distinct depends_on_task_id are required' });
      }
      const [{ data: tasks, error: tasksError }, { data: edges, error: edgesError }] = await Promise.all([
        supabase.from('tasks').select('id,status'),
        supabase.from('task_dependencies').select('task_id,depends_on_task_id,handoff_status'),
      ]);
      if (tasksError) throw tasksError;
      if (edgesError) throw edgesError;
      const taskIds = new Set((tasks || []).map(task => Number(task.id)));
      if (!taskIds.has(taskId) || !taskIds.has(prerequisiteId)) {
        return res.status(404).json({ error: 'Task or prerequisite task not found' });
      }
      const downstreamTask = (tasks || []).find(task => Number(task.id) === taskId);
      if (downstreamTask.status !== 'queued') return res.status(409).json({ error: 'Dependencies can only be added while downstream task is queued' });
      const criteria = jsonArray(body.acceptance_criteria);
      if (!criteria.length) return res.status(400).json({ error: 'At least one acceptance criterion required' });
      const graphTasks = (tasks || []).map(task => ({ id: String(task.id), status: task.status }));
      const graphEdges = [...(edges || []).map(edge => ({
        task_id: String(edge.task_id),
        depends_on_task_id: String(edge.depends_on_task_id),
        accepted: edge.handoff_status === 'accepted',
      })), { task_id: String(taskId), depends_on_task_id: String(prerequisiteId), accepted: false }];
      const graph = validateTaskGraph(graphTasks, graphEdges);
      if (!graph.ok) return res.status(409).json({ error: 'Dependency graph invalid', details: graph.errors });
      const { data, error } = await supabase.from('task_dependencies').insert({
        task_id: taskId,
        depends_on_task_id: prerequisiteId,
        acceptance_criteria: criteria,
        handoff_status: 'pending',
      }).select().single();
      if (error?.code === '23505') return res.status(409).json({ error: 'Dependency already exists' });
      if (error) throw error;
      return res.status(201).json({ ok: true, dependency: data });
    }

    const dependencyId = cleanId(body.dependency_id);
    if (!dependencyId) return res.status(400).json({ error: 'dependency_id required' });
    const { data: edge, error: edgeError } = await supabase.from('task_dependencies')
      .select('*').eq('id', dependencyId).maybeSingle();
    if (edgeError) throw edgeError;
    if (!edge) return res.status(404).json({ error: 'Dependency not found' });

    if (action === 'submit') {
      const { data: producerTask, error: producerError } = await supabase.from('tasks')
        .select('id,status').eq('id', edge.depends_on_task_id).maybeSingle();
      if (producerError) throw producerError;
      if (!producerTask || producerTask.status !== 'done') return res.status(409).json({ error: 'Producer task must be completed first' });
      const criteria = jsonArray(edge.acceptance_criteria);
      if (!criteria.length) return res.status(409).json({ error: 'Acceptance criteria required' });
      const evidence = {
        artifact_url: body.artifact_uri,
        version: body.artifact_version,
        sha256: body.artifact_sha256,
      };
      const validation = validateArtifactEvidence(evidence);
      if (!validation.ok) return res.status(400).json({ error: 'Artifact evidence invalid', details: validation.errors });
      const specVersion = typeof body.spec_version === 'string' ? body.spec_version.trim() : '';
      if (!specVersion) return res.status(400).json({ error: 'spec_version required' });
      const qcEvidence = body.qc_evidence && typeof body.qc_evidence === 'object' && !Array.isArray(body.qc_evidence) ? body.qc_evidence : {};
      if (typeof qcEvidence.reviewer !== 'string' || !qcEvidence.reviewer.trim() || !Array.isArray(qcEvidence.checks) || qcEvidence.checks.length === 0) return res.status(400).json({ error: 'QC reviewer and checks required' });
      const { data, error } = await supabase.from('task_dependencies').update({
        handoff_status: 'submitted',
        artifact_uri: evidence.artifact_url,
        artifact_sha256: evidence.sha256.toLowerCase(),
        artifact_version: evidence.version,
        spec_version: specVersion,
        qc_evidence: qcEvidence,
        submitted_at: new Date().toISOString(),
        accepted_at: null,
        accepted_by: null,
        rejection_reason: null,
      }).eq('id', dependencyId).select().single();
      if (error) throw error;

      // A changed upstream artifact invalidates accepted handoffs downstream.
      const queue = [Number(edge.task_id)];
      const visited = new Set();
      while (queue.length) {
        const upstreamId = queue.shift();
        if (visited.has(upstreamId)) continue;
        visited.add(upstreamId);
        const { data: downstreamEdges, error: downstreamError } = await supabase.from('task_dependencies')
          .select('id,task_id,handoff_status').eq('depends_on_task_id', upstreamId);
        if (downstreamError) throw downstreamError;
        for (const downstream of downstreamEdges || []) {
          if (downstream.handoff_status === 'accepted' || downstream.handoff_status === 'submitted') {
            const { error: staleError } = await supabase.from('task_dependencies')
              .update({ handoff_status: 'stale', accepted_at: null, accepted_by: null, rejection_reason: 'Upstream artifact changed; resubmit and re-review.' })
              .eq('id', downstream.id);
            if (staleError) throw staleError;
          }
          queue.push(Number(downstream.task_id));
        }
      }
      return res.status(200).json({ ok: true, dependency: data, downstream_invalidated: true });
    }

    if (action === 'accept') {
      if (edge.handoff_status !== 'submitted') return res.status(409).json({ error: 'Only submitted handoffs can be accepted' });
      if (!edge.artifact_uri || !edge.artifact_sha256 || !edge.artifact_version || !edge.spec_version) {
        return res.status(409).json({ error: 'Handoff artifact evidence is incomplete' });
      }
      const { data, error } = await supabase.from('task_dependencies').update({
        handoff_status: 'accepted',
        accepted_at: new Date().toISOString(),
        accepted_by: typeof body.accepted_by === 'string' && body.accepted_by.trim() ? body.accepted_by.trim().slice(0, 120) : 'owner-review',
        rejection_reason: null,
      }).eq('id', dependencyId).eq('handoff_status', 'submitted').select().maybeSingle();
      if (error) throw error;
      if (!data) return res.status(409).json({ error: 'Handoff state changed; refresh and retry' });
      return res.status(200).json({ ok: true, dependency: data });
    }

    if (action === 'reject') {
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 2000) : '';
      if (!reason) return res.status(400).json({ error: 'Rejection reason required' });
      if (edge.handoff_status !== 'submitted') return res.status(409).json({ error: 'Only submitted handoffs can be rejected' });
      const { data, error } = await supabase.from('task_dependencies').update({
        handoff_status: 'rejected',
        accepted_at: null,
        accepted_by: null,
        rejection_reason: reason,
      }).eq('id', dependencyId).eq('handoff_status', 'submitted').select().maybeSingle();
      if (error) throw error;
      if (!data) return res.status(409).json({ error: 'Handoff state changed; refresh and retry' });
      return res.status(200).json({ ok: true, dependency: data });
    }

    return res.status(400).json({ error: 'Unsupported action' });
  } catch (error) {
    console.error('[company-handoff] API error:', error);
    return res.status(500).json({ error: error?.message || 'Handoff operation failed' });
  }
}
