import supabase from './db-client.js';

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

async function setMemberActive(memberId, isActive) {
  const { data, error } = await supabase.rpc('set_company_member_active', {
    p_member_id: memberId,
    p_is_active: isActive,
  });
  if (error) {
    const status = error.code === 'P0001' ? 409 : 500;
    const message = String(error.message || error).slice(0, 500);
    return { error: { status, message } };
  }
  return { data: data?.member || data };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    if (req.method === 'GET') {
      const { data, error } = await supabase.from('company_members').select('*').order('id', { ascending: true });
      if (error) throw error;
      return res.status(200).json(data);
    }
    if (req.method === 'POST') {
      const { company_id, agent_id, agent_name } = req.body;
      if (!positiveInteger(company_id) || !agent_name || typeof agent_name !== 'string') {
        return res.status(400).json({ error: 'Valid company_id and agent_name required' });
      }
      const { data: dup, error: dupError } = await supabase.from('company_members').select('id')
        .eq('company_id', company_id).eq('agent_name', agent_name);
      if (dupError) throw dupError;
      if (dup && dup.length) return res.status(400).json({ error: agent_name + ' is already on this company roster.' });
      const { data, error } = await supabase.from('company_members')
        .insert({ company_id, agent_id: positiveInteger(agent_id), agent_name, is_active: false }).select().single();
      if (error) throw error;
      const { data: comp } = await supabase.from('companies').select('*').eq('id', company_id).single();
      if (comp) {
        await supabase.from('activity').insert({
          type: 'event',
          title: 'Roster candidate: ' + agent_name + ' added to ' + comp.name,
          building_slug: comp.building_slug,
          detail: 'Candidate remains inactive until Academy practical qualification and company readiness review pass.',
        });
      }
      return res.status(201).json(data);
    }
    if (req.method === 'PUT') {
      const memberId = positiveInteger(req.body?.id);
      if (!memberId || typeof req.body?.is_active !== 'boolean') {
        return res.status(400).json({ error: 'Valid member id and boolean is_active required' });
      }
      const result = await setMemberActive(memberId, req.body.is_active);
      if (result.error) return res.status(result.error.status).json({ error: result.error.message });
      return res.status(200).json(result.data);
    }
    if (req.method === 'DELETE') {
      const memberId = positiveInteger(req.body?.id);
      if (!memberId) return res.status(400).json({ error: 'Valid member id required' });
      const result = await setMemberActive(memberId, false);
      if (result.error) return res.status(result.error.status).json({ error: result.error.message });
      return res.status(200).json({ ok: true, archived: result.data });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('API error:', err);
    return res.status(500).json({ error: err.message });
  }
}
