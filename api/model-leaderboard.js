import supabase from './db-client.js';
import { buildModelLeaderboard } from './model-leaderboard-core.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { data, error } = await supabase
      .from('agent_runs')
      .select('agent_id,provider,model,status,started_at,completed_at,agent:agents(name,role)')
      .order('started_at', { ascending: false })
      .limit(5000);
    if (error) throw error;
    return res.status(200).json({
      items: buildModelLeaderboard(data || []),
      sampled_runs: (data || []).length,
      metric_note: 'Success rate is successful runs / completed runs in the sampled ledger. Independent verifier pass rate is not yet recorded.',
    });
  } catch (error) {
    console.error('Model leaderboard query failed:', String(error?.message || error).slice(0, 300));
    return res.status(500).json({ error: 'Could not load model leaderboard' });
  }
}
