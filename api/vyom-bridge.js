import supabase from './db-client.js';
import { isBridgeAuthorized, validateBridgeTask } from './vyom-bridge-policy.js';

const VYOM_COMPANY_ID = 16;
const VYOM_TEAM_ID = '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9';
const TASK_FIELDS = 'id,title,description,status,progress,priority,deliverable_type,agent_name,company_id,team_id,created_at,updated_at,started_at,completed_at';

function unauthorized(res) {
  return res.status(401).json({ error: 'Unauthorized bridge request' });
}

export default async function handler(req, res) {
  if (!isBridgeAuthorized(req.headers?.authorization, process.env.AUTOPOLIS_VYOM_BRIDGE_TOKEN)) {
    return unauthorized(res);
  }
  try {
    if (req.method === 'GET') {
      const { data: teams, error: teamError } = await supabase.from('agent_teams')
        .select('id,company_id,name')
        .not('company_id', 'is', null);
      if (teamError) throw teamError;
      const teamIds = (teams || []).map(team => team.id);
      if (!teamIds.length) return res.status(200).json({ tasks: [] });

      const { data: rows, error } = await supabase.from('tasks')
        .select(TASK_FIELDS)
        .in('team_id', teamIds)
        .not('status', 'in', '(completed,cancelled)')
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) throw error;

      const companyIds = [...new Set((rows || []).map(task => Number(task.company_id)).filter(Number.isInteger))];
      const { data: companies, error: companyError } = companyIds.length
        ? await supabase.from('companies').select('id,name').in('id', companyIds)
        : { data: [], error: null };
      if (companyError) throw companyError;
      const companyNames = new Map((companies || []).map(company => [Number(company.id), company.name]));
      const teamNames = new Map((teams || []).map(team => [String(team.id), team.name]));
      const tasks = (rows || []).map(task => ({
        ...task,
        company_name: companyNames.get(Number(task.company_id)) || '',
        team_name: teamNames.get(String(task.team_id)) || '',
      }));
      return res.status(200).json({ tasks });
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
