import supabase from './db-client.js';
import { isBridgeAuthorized, validateBridgeTask } from './vyom-bridge-policy.js';

const VYOM_COMPANY_ID = 16;
const VYOM_TEAM_ID = '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9';
const TASK_FIELDS = 'id,title,description,status,progress,priority,deliverable_type,agent_name,created_at,updated_at,started_at,completed_at,error';

function unauthorized(res) {
  return res.status(401).json({ error: 'Unauthorized bridge request' });
}

export default async function handler(req, res) {
  if (!isBridgeAuthorized(req.headers?.authorization, process.env.AUTOPOLIS_VYOM_BRIDGE_TOKEN)) {
    return unauthorized(res);
  }
  try {
    if (req.method === 'GET') {
      const { data, error } = await supabase.from('tasks')
        .select(TASK_FIELDS)
        .eq('company_id', VYOM_COMPANY_ID)
        .eq('team_id', VYOM_TEAM_ID)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return res.status(200).json({ tasks: data || [] });
    }

    if (req.method === 'POST') {
      let input;
      try {
        input = validateBridgeTask(req.body || {});
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }

      const { data: company, error: companyError } = await supabase.from('companies')
        .select('id,building_slug')
        .eq('id', VYOM_COMPANY_ID)
        .maybeSingle();
      if (companyError) throw companyError;
      if (!company) return res.status(503).json({ error: 'Vyom Construction company is not configured' });

      const { data, error } = await supabase.from('tasks').insert({
        ...input,
        building_slug: company.building_slug || 'operations-tower',
        agent_name: 'Vyom Autonomous Bridge',
        company_id: VYOM_COMPANY_ID,
        team_id: VYOM_TEAM_ID,
        assigned_agent_id: null,
        status: 'queued',
        progress: 0,
      }).select(TASK_FIELDS).single();
      if (error) throw error;
      return res.status(201).json({ task: data });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Vyom bridge API error:', error);
    return res.status(500).json({ error: 'Vyom bridge request failed' });
  }
}
