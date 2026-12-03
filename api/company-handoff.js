import supabase from './db-client.js';
import { validateTaskGraph, validateArtifactEvidence, validateAcceptanceCriteria, validateQcChecks } from './task-dependency-policy.js';

function isOwner(req) {
  const token = process.env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '';
  return Boolean(token && req.headers?.authorization === 'Bearer ' + token);
}

function cleanId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function jsonArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function bearerToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

async function hasReviewerRole(companyId, userId, role) {
  const { data, error } = await supabase.from('company_handoff_reviewers')
    .select('id').eq('company_id', companyId).eq('auth_user_id', userId)
    .eq('role', role).eq('is_active', true).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}


export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const body = req.body || {};
    const action = String(body.action || '');
    let authUser = null;
    if (action === 'link' || action === 'assign_reviewer' || action === 'remove_reviewer') {
      if (!isOwner(req)) return res.status(401).json({ error: 'Owner lifecycle token required' });
    } else if (['submit', 'accept', 'reject'].includes(action)) {
      const token = bearerToken(req);
      if (!token) return res.status(401).json({ error: 'Supabase user access token required' });
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data?.user) return res.status(401).json({ error: 'Invalid or expired Supabase user token' });
      authUser = data.user;
    } else {
      return res.status(400).json({ error: 'Unsupported action' });
    }

    if (action === 'assign_reviewer') {
      const companyId = cleanId(body.company_id);
      const userId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
      const role = String(body.role || '');
      if (!companyId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId) || !['receiver', 'qc'].includes(role)) {
        return res.status(400).json({ error: 'Valid company_id, Supabase user_id UUID, and role receiver|qc required' });
      }
      const { data: company, error: companyError } = await supabase.from('companies').select('id').eq('id', companyId).maybeSingle();
      if (companyError) throw companyError;
      if (!company) return res.status(404).json({ error: 'Company not found' });
      const { data: userResult, error: userError } = await supabase.auth.admin.getUserById(userId);
      if (userError || !userResult?.user) return res.status(404).json({ error: 'Supabase Auth user not found' });
      const { data, error } = await supabase.from('company_handoff_reviewers').upsert({
        company_id: companyId, auth_user_id: userId, role, is_active: true,
      }, { onConflict: 'company_id,auth_user_id,role' }).select().single();
      if (error) throw error;
      return res.status(201).json({ ok: true, reviewer: data });
    }
    if (action === 'remove_reviewer') {
      const reviewerId = cleanId(body.reviewer_id);
      if (!reviewerId) return res.status(400).json({ error: 'reviewer_id required' });
      const { data, error } = await supabase.from('company_handoff_reviewers')
        .update({ is_active: false }).eq('id', reviewerId).select().maybeSingle();
      if (error) throw error;
      if (!data) return res.status(404).json({ error: 'Reviewer assignment not found' });
      return res.status(200).json({ ok: true, reviewer: data });
    }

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
      const criteriaValidation = validateAcceptanceCriteria(body.acceptance_criteria);
      if (!criteriaValidation.ok) return res.status(400).json({ error: 'Acceptance criteria invalid', details: criteriaValidation.errors });
      const criteria = criteriaValidation.criteria;
      const graphTasks = (tasks || []).map(task => ({ id: String(task.id), status: task.status }));
      const graphEdges = [...(edges || []).map(edge => ({
        task_id: String(edge.task_id),
        depends_on_task_id: String(edge.depends_on_task_id),
        accepted: edge.handoff_status === 'accepted',
      })), { task_id: String(taskId), depends_on_task_id: String(prerequisiteId), accepted: false }];
      const graph = validateTaskGraph(graphTasks, graphEdges);
      if (!graph.ok) return res.status(409).json({ error: 'Dependency graph invalid', details: graph.errors });
      const { data: linkResult, error: linkError } = await supabase.rpc('link_task_dependency', {
        p_task_id: taskId,
        p_depends_on_task_id: prerequisiteId,
        p_acceptance_criteria: criteria,
      });
      if (linkError?.code === '23505') return res.status(409).json({ error: 'Dependency already exists' });
      if (linkError) throw linkError;
      if (!linkResult?.ok) {
        const code = linkResult?.code || 'dependency_link_failed';
        const status = ['task_not_found', 'prerequisite_not_found'].includes(code) ? 404
          : code === 'invalid_acceptance_criteria' || code === 'invalid_task_id' ? 400 : 409;
        const messages = {
          task_not_found: 'Downstream task not found',
          prerequisite_not_found: 'Prerequisite task not found',
          downstream_not_queued: 'Dependencies can only be added while downstream task is queued',
          self_dependency: 'A task cannot depend on itself',
          cycle: 'Dependency would create a cycle',
          invalid_acceptance_criteria: 'At least one acceptance criterion required',
          invalid_task_id: 'Valid task IDs required',
        };
        return res.status(status).json({ error: messages[code] || 'Dependency link rejected', code });
      }
      return res.status(201).json({ ok: true, dependency: linkResult.dependency });
    }

    const dependencyId = cleanId(body.dependency_id);
    if (!dependencyId) return res.status(400).json({ error: 'dependency_id required' });
    const { data: edge, error: edgeError } = await supabase.from('task_dependencies')
      .select('*').eq('id', dependencyId).maybeSingle();
    if (edgeError) throw edgeError;
    if (!edge) return res.status(404).json({ error: 'Dependency not found' });

    if (action === 'submit') {
      const { data: producerTask, error: producerError } = await supabase.from('tasks')
        .select('id,status,company_id').eq('id', edge.depends_on_task_id).maybeSingle();
      if (producerError) throw producerError;
      if (!producerTask || producerTask.status !== 'done') return res.status(409).json({ error: 'Producer task must be completed first' });
      if (!producerTask.company_id) return res.status(409).json({ error: 'Handoff producer must belong to a company' });
      if (!await hasReviewerRole(producerTask.company_id, authUser.id, 'qc')) {
        return res.status(403).json({ error: 'User is not an active QC reviewer for the producer company' });
      }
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
      const suppliedQc = body.qc_evidence && typeof body.qc_evidence === 'object' && !Array.isArray(body.qc_evidence) ? body.qc_evidence : {};
      const qcValidation = validateQcChecks(suppliedQc.checks);
      if (!qcValidation.ok) return res.status(400).json({ error: 'QC evidence invalid', details: qcValidation.errors });
      const qcEvidence = {
        reviewer: authUser.email || authUser.id,
        reviewer_user_id: authUser.id,
        reviewer_company_id: producerTask.company_id,
        checks: qcValidation.checks,
      };
      const { data: submission, error } = await supabase.rpc('submit_task_handoff', {
        p_dependency_id: dependencyId,
        p_producer_task_id: edge.depends_on_task_id,
        p_expected_status: edge.handoff_status,
        p_artifact_uri: evidence.artifact_url,
        p_artifact_sha256: evidence.sha256.toLowerCase(),
        p_artifact_version: evidence.version,
        p_spec_version: specVersion,
        p_qc_evidence: qcEvidence,
        p_submitted_at: new Date().toISOString(),
      });
      if (error) throw error;
      if (!submission?.ok) {
        const status = submission?.code === 'producer_not_found' ? 404
          : submission?.code === 'invalid_handoff_evidence' ? 400 : 409;
        return res.status(status).json({ error: 'Handoff submission rejected: ' + String(submission?.code || 'unknown') });
      }
      return res.status(200).json({ ok: true, dependency: submission.dependency, downstream_invalidated: true });
    }

    if (action === 'accept') {
      const { data: downstreamTask, error: downstreamError } = await supabase.from('tasks')
        .select('id,company_id').eq('id', edge.task_id).maybeSingle();
      if (downstreamError) throw downstreamError;
      if (!downstreamTask?.company_id || !await hasReviewerRole(downstreamTask.company_id, authUser.id, 'receiver')) {
        return res.status(403).json({ error: 'User is not an active receiver for the downstream company' });
      }
      if (edge.handoff_status !== 'submitted') return res.status(409).json({ error: 'Only submitted handoffs can be accepted' });
      if (!edge.artifact_uri || !edge.artifact_sha256 || !edge.artifact_version || !edge.spec_version) {
        return res.status(409).json({ error: 'Handoff artifact evidence is incomplete' });
      }
      const { data: acceptance, error } = await supabase.rpc('accept_task_handoff', {
        p_dependency_id: dependencyId,
        p_producer_task_id: edge.depends_on_task_id,
        p_accepted_at: new Date().toISOString(),
        p_accepted_by: authUser.email || authUser.id,
      });
      if (error) throw error;
      if (!acceptance?.ok) {
        const status = acceptance?.code === 'producer_not_found' ? 404 : 409;
        return res.status(status).json({ error: 'Handoff acceptance rejected: ' + String(acceptance?.code || 'unknown') });
      }
      return res.status(200).json({ ok: true, dependency: acceptance.dependency });
    }

    if (action === 'reject') {
      const { data: downstreamTask, error: downstreamError } = await supabase.from('tasks')
        .select('id,company_id').eq('id', edge.task_id).maybeSingle();
      if (downstreamError) throw downstreamError;
      if (!downstreamTask?.company_id || !await hasReviewerRole(downstreamTask.company_id, authUser.id, 'receiver')) {
        return res.status(403).json({ error: 'User is not an active receiver for the downstream company' });
      }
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
