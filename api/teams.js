import supabase from './db-client.js';

function isOwner(req) {
  const token = process.env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '';
  return Boolean(token && req.headers?.authorization === 'Bearer ' + token);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!isOwner(req)) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { data: teams, error: teamsError } = await supabase.from('agent_teams')
      .select('id,company_id,team_key,name,mission,lead_agent_id,failure_detector_agent_id,status,created_at')
      .order('team_key', { ascending: true });
    if (teamsError) throw teamsError;

    const teamIds = (teams || []).map(team => team.id);
    if (!teamIds.length) return res.status(200).json([]);

    const [{ data: members, error: membersError }, { data: tasks, error: tasksError }, { data: failures, error: failuresError }] = await Promise.all([
      supabase.from('agent_team_members')
        .select('team_id,agent_id,team_role,is_active,agent:agents(id,name,role,status)')
        .in('team_id', teamIds).eq('is_active', true),
      supabase.from('tasks')
        .select('id,team_id,title,status,priority,assigned_agent_id,worker_slot,attempts,progress,error')
        .in('team_id', teamIds).order('id', { ascending: false }).limit(250),
      supabase.from('agent_team_failures')
        .select('id,team_id,task_id,failed_agent_id,replacement_agent_id,attempt_number,status,reason,created_at')
        .in('team_id', teamIds).order('created_at', { ascending: false }).limit(100),
    ]);
    if (membersError) throw membersError;
    if (tasksError) throw tasksError;
    if (failuresError) throw failuresError;

    return res.status(200).json((teams || []).map(team => ({
      ...team,
      members: (members || []).filter(member => member.team_id === team.id),
      tasks: (tasks || []).filter(task => task.team_id === team.id),
      failures: (failures || []).filter(failure => failure.team_id === team.id),
    })));
  } catch (error) {
    console.error('Team API error:', error);
    return res.status(500).json({ error: 'Could not load team status' });
  }
}
