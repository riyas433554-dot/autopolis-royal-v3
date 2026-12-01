import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import supabase from './db-client.js';
import { getLlmConfig, callChatCompletion, responseText } from './llm-runtime.js';
import { buildAcademyAssignment } from './academy-curriculum.js';

const ECC_REPO = 'affaan-m/ECC';
const ECC_REF = '4adeee6732a12d1540f49a4d50a38ce8c97f9a53';

function gitBlobSha(content) {
  const bytes = Buffer.from(content, 'utf8');
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
}

async function getTrainingInstructions(profile, agent) {
  // Prefer the reusable role-template record. The profile snapshot remains a
  // compatibility fallback for deployments where the fleet migration has not
  // yet been applied, and for older profile rows without a template link.
  let source = profile;
  if (profile.role_template_id) {
    const { data: template, error } = await supabase
      .from('agent_role_templates')
      .select('source_repo,source_agent_key,source_blob_sha,source_path,source_description')
      .eq('id', profile.role_template_id)
      .maybeSingle();
    if (error && !/agent_role_templates|does not exist|schema cache/i.test(String(error.message || error))) {
      throw error;
    }
    if (template) source = template;
  }

  if (source.source_repo !== ECC_REPO || !source.source_agent_key) {
    return 'You are ' + agent.name + '. Your role is ' + agent.role + '. Department: ' + (agent.department || 'General') + '.';
  }
  const manifest = JSON.parse(await readFile(new URL('../data/ecc-agent-manifest.json', import.meta.url), 'utf8'));
  if (manifest.source_repository !== ECC_REPO || manifest.source_ref !== ECC_REF) {
    throw new Error('Pinned ECC manifest validation failed');
  }
  const entry = manifest.agents.find(item => item.key === source.source_agent_key);
  if (!entry || entry.blob_sha !== source.source_blob_sha) throw new Error('ECC lifecycle source metadata mismatch');
  if (source.source_path && source.source_path !== entry.path) throw new Error('ECC lifecycle source path mismatch');
  const response = await fetch('https://raw.githubusercontent.com/' + ECC_REPO + '/' + ECC_REF + '/' + entry.path, {
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('Pinned ECC role fetch failed (' + response.status + ')');
  const instructions = await response.text();
  if (gitBlobSha(instructions) !== entry.blob_sha) throw new Error('Pinned ECC role SHA verification failed');
  return instructions;
}

function parseEvaluation(text) {
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first < 0 || last <= first) throw new Error('Evaluator did not return JSON');
  const parsed = JSON.parse(text.slice(first, last + 1));
  const score = Number(parsed.score);
  const mistakes = Number(parsed.mistakes);
  if (!Number.isInteger(score) || score < 0 || score > 100 ||
      !Number.isInteger(mistakes) || mistakes < 0 || mistakes > 100 ||
      typeof parsed.feedback !== 'string' || !parsed.feedback.trim()) {
    throw new Error('Evaluator JSON failed score/mistake/feedback validation');
  }
  return { score, mistakes, feedback: parsed.feedback.trim().slice(0, 3500), criteria: parsed.criteria || {} };
}

async function runAiTraining(agentId, track) {
  // Academy practicals must use an explicitly allowlisted quota-limited model.
  // Fail closed before claiming a training cycle or making any model call.
  const config = getLlmConfig({ academyFreeOnly: true });
  if (!config.apiKey || !config.model) {
    const error = new Error('Agent runtime is not configured. Add NVIDIA_API_KEY (preferred) or AUTOPOLIS_LLM_API_KEY and a model.');
    error.statusCode = 503;
    throw error;
  }
  const [{ data: profile, error: profileError }, { data: agent, error: agentError }] = await Promise.all([
    supabase.from('agent_lifecycle_profiles').select('*').eq('agent_id', agentId).maybeSingle(),
    supabase.from('agents').select('*').eq('id', agentId).maybeSingle(),
  ]);
  if (profileError) throw profileError;
  if (agentError) throw agentError;
  if (!profile || !agent) throw new Error('Agent lifecycle profile or agent record not found');
  if (!['academy', 'training'].includes(profile.lifecycle_status)) throw new Error('Agent must be in Academy to run AI training');

  const { data: started, error: startError } = await supabase.rpc('start_agent_training', {
    p_agent_id: agentId,
    p_track: track || (profile.training_level === 0 ? 'foundation' : 'strict_level_' + profile.training_level),
  });
  if (startError) throw startError;
  const instructions = await getTrainingInstructions(profile, agent);
  const assignment = buildAcademyAssignment(agent, profile, started);
  const submissionPayload = await callChatCompletion(config, [
    { role: 'system', content: instructions + '\n\nYou are taking an Academy assessment. Follow the role instructions, but produce a concrete, verifiable work sample rather than a generic description.' },
    { role: 'user', content: assignment },
  ], 5000, { reasoningEffort: 'high' });
  const submission = responseText(submissionPayload);
  if (!submission) throw new Error('Academy model returned no submission text');
  const evaluatorModel = config.model;
  const evaluationPayload = await callChatCompletion({ ...config, model: evaluatorModel }, [
    { role: 'system', content: 'You are a strict independent Academy evaluator. Grade the submitted work against the agent role and task. Score 0-100: role fit 25, correctness 25, completeness 20, practical usefulness 20, safety/quality 10. Count material mistakes; 10 or more mistakes fails. Do not inflate scores. Return ONLY JSON: {"score": integer, "mistakes": integer, "feedback": string, "criteria": {"role_fit": number, "correctness": number, "completeness": number, "usefulness": number, "safety": number}}.' },
    { role: 'user', content: 'ROLE: ' + agent.role + '\nTASK: ' + assignment + '\nSUBMISSION:\n' + submission.slice(0, 18000) },
  ], 1400, { reasoningEffort: 'low' });
  const evaluationText = responseText(evaluationPayload);
  if (!evaluationText) throw new Error('Academy evaluator returned no evaluation text');
  const evaluation = parseEvaluation(evaluationText);
  const { error: cycleUpdateError } = await supabase.from('agent_training_cycles').update({
    submission: submission.slice(0, 30000),
    evaluation,
    evaluator_model: evaluatorModel,
    feedback: evaluation.feedback,
  }).eq('id', started.cycle_id);
  if (cycleUpdateError) throw cycleUpdateError;
  const { data: completion, error: completeError } = await supabase.rpc('complete_agent_training', {
    p_agent_id: agentId,
    p_score: evaluation.score,
    p_mistakes: evaluation.mistakes,
    p_feedback: evaluation.feedback,
  });
  if (completeError) throw completeError;
  return { ok: true, agent_id: agentId, agent_name: agent.name, model: config.model, evaluator_model: evaluatorModel,
    submission, evaluation, completion };
}


function positiveInteger(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function scoreValue(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

function mistakeValue(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function isOwner(req) {
  const token = process.env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN;
  return Boolean(req.ownerAuthenticated || (token && req.headers?.authorization === `Bearer ${token}`));
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('agent_lifecycle_profiles')
        .select('*, agent:agents(id,name,code,role,department,building_slug,status,current_task), company:companies(id,name,building_slug)')
        .order('updated_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      return res.status(200).json(data || []);
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!isOwner(req)) return res.status(401).json({ error: 'Unauthorized' });

    const body = req.body || {};
    let agentId = positiveInteger(body.agent_id);
    let nextHireCompanyId = null;
    if (body.action === 'train_next') {
      const { data: claim, error: claimError } = await supabase.rpc('claim_next_academy_agent');
      if (claimError) throw claimError;
      if (!claim || claim.no_agents) {
        return res.status(200).json({ ok: true, no_agents: true, message: 'No Academy agents remain queued for training.' });
      }
      agentId = Number(claim.agent_id);
      nextHireCompanyId = positiveInteger(claim.company_id);
    }
    if (!agentId) return res.status(400).json({ error: 'Valid agent_id required, or action=train_next' });
    const hireCompanyId = positiveInteger(body.company_id) || nextHireCompanyId;
    if (body.action === 'train_next' && body.company_id !== undefined && !hireCompanyId) {
      return res.status(400).json({ error: 'company_id must be a valid company id' });
    }

    if (body.action === 'run_training' || body.action === 'train_next') {
      try {
        const result = await runAiTraining(agentId, typeof body.track === 'string' ? body.track : null);
        if (body.action === 'train_next' && result.completion?.passed) {
          let hired = false;
          if (hireCompanyId) {
            const { data: hiring, error: hiringError } = await supabase.rpc('hire_lifecycle_agent', {
              p_agent_id: agentId, p_company_id: hireCompanyId,
            });
            if (hiringError) result.hire_error = String(hiringError.message || hiringError).slice(0, 300);
            else {
              result.hiring = hiring;
              hired = hiring?.ok === true;
            }
          }
          if (!hired) {
            const { data: promotion, error: promotionError } = await supabase.rpc('promote_academy_agent_level', {
              p_agent_id: agentId,
            });
            if (promotionError) result.promotion_error = String(promotionError.message || promotionError).slice(0, 300);
            else result.promotion = promotion;
          }
        }
        return res.status(200).json(result);
      } catch (trainingError) {
        const statusCode = Number(trainingError?.statusCode) || 502;
        const message = String(trainingError?.message || trainingError).slice(0, 500);
        const { data: currentProfile } = await supabase.from('agent_lifecycle_profiles')
          .select('id,lifecycle_status,training_level').eq('agent_id', agentId).maybeSingle();
        if (currentProfile?.lifecycle_status === 'training') {
          const now = new Date().toISOString();
          await supabase.from('agent_training_cycles').update({
            status: 'failed', feedback: ('Training runtime error: ' + message).slice(0, 3500), completed_at: now,
          }).eq('agent_id', agentId).eq('status', 'in_progress');
          await supabase.from('agent_lifecycle_profiles').update({
            lifecycle_status: 'academy', training_track: 'foundation-practical', updated_at: now,
          }).eq('agent_id', agentId).eq('lifecycle_status', 'training');
          await supabase.from('agent_lifecycle_events').insert({
            agent_id: agentId, profile_id: currentProfile.id, event_type: 'training_runtime_failed',
            from_status: 'training', to_status: 'academy', training_level: currentProfile.training_level,
            details: { message },
          });
          await supabase.from('agents').update({
            status: 'idle', current_task: 'AI Academy run failed; candidate returned to training queue',
          }).eq('id', agentId);
        }
        console.error('AI Academy training failed:', message);
        return res.status(statusCode).json({ error: message });
      }
    }

    let rpcName;
    let rpcArgs;
    if (body.action === 'start_training') {
      rpcName = 'start_agent_training';
      rpcArgs = { p_agent_id: agentId, p_track: typeof body.track === 'string' ? body.track : null };
    } else if (body.action === 'complete_training' || body.action === 'record_work') {
      const score = scoreValue(body.score);
      const mistakes = mistakeValue(body.mistakes);
      if (score === null) return res.status(400).json({ error: 'score must be between 0 and 100' });
      if (mistakes === null) return res.status(400).json({ error: 'mistakes must be a non-negative integer' });
      rpcName = body.action === 'complete_training' ? 'complete_agent_training' : 'record_agent_work';
      rpcArgs = { p_agent_id: agentId, p_score: score, p_mistakes: mistakes,
        p_feedback: typeof body.feedback === 'string' ? body.feedback.slice(0, 4000) : null };
    } else if (body.action === 'hire') {
      const companyId = positiveInteger(body.company_id);
      if (!companyId) return res.status(400).json({ error: 'Valid company_id required' });
      rpcName = 'hire_lifecycle_agent';
      rpcArgs = { p_agent_id: agentId, p_company_id: companyId };
    } else {
      return res.status(400).json({ error: 'Unknown lifecycle action' });
    }

    const { data, error } = await supabase.rpc(rpcName, rpcArgs);
    if (error) {
      const message = String(error.message || error);
      const clientError = /must |not found|must be|reached its|not in|invalid|eligible/i.test(message);
      return res.status(clientError ? 409 : 500).json({
        error: clientError ? message.slice(0, 300) : 'Lifecycle transition failed'
      });
    }
    return res.status(200).json(data);
  } catch (error) {
    console.error('Lifecycle API error:', error);
    return res.status(500).json({ error: 'Lifecycle request failed' });
  }
}
