import supabase from './db-client.js';

const COMPANY_ACTIVE_LIMIT = 40;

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
      if (!company_id || !agent_name) return res.status(400).json({ error: 'company_id and agent_name required' });
      const { data: dup, error: dupError } = await supabase.from('company_members').select('id')
        .eq('company_id', company_id).eq('agent_name', agent_name);
      if (dupError) throw dupError;
      if (dup && dup.length) return res.status(400).json({ error: agent_name + ' is already on this company roster.' });
      const { data, error } = await supabase.from('company_members')
        .insert({ company_id, agent_id: agent_id || null, agent_name, is_active: false }).select().single();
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
      const { id, is_active } = req.body;
      const { data: member, error: e1 } = await supabase.from('company_members').select('*').eq('id', id).single();
      if (e1) throw e1;
      if (is_active === true && !member.is_active) {
        if (!member.agent_id) {
          return res.status(409).json({ error: 'This roster entry has no linked agent. Link and qualify the agent through Academy before activation.' });
        }
        const { data: profile, error: profileError } = await supabase.from('agent_lifecycle_profiles')
          .select('lifecycle_status,company_id').eq('agent_id', member.agent_id).maybeSingle();
        if (profileError) throw profileError;
        if (!profile || profile.lifecycle_status !== 'company' || Number(profile.company_id) !== Number(member.company_id)) {
          return res.status(409).json({ error: 'Agent is not qualified and assigned to this company. Complete the Academy practical and lifecycle hiring first.' });
        }
        const { data: review, error: reviewError } = await supabase.from('company_fleet_roster')
          .select('review_status').eq('company_id', member.company_id).eq('included', true).maybeSingle();
        if (reviewError) throw reviewError;
        if (!review || review.review_status !== 'ready') {
          return res.status(409).json({ error: 'Company review is not ready. Fix the listed gaps and submit evidence before activating agents.' });
        }
        const { data: actives, error: activeError } = await supabase.from('company_members')
          .select('id').eq('company_id', member.company_id).eq('is_active', true);
        if (activeError) throw activeError;
        if (actives && actives.length >= COMPANY_ACTIVE_LIMIT) {
          return res.status(400).json({ error: 'Company limit reached: 40 active agents. Deactivate one agent before activating another.' });
        }
      }
      const { data, error } = await supabase.from('company_members').update({ is_active: Boolean(is_active) }).eq('id', id).select().single();
      if (error) throw error;
      return res.status(200).json(data);
    }
    if (req.method === 'DELETE') {
      const { id } = req.body;
      const { data, error } = await supabase.from('company_members').update({ is_active: false }).eq('id', id).select('id,is_active').single();
      if (error) throw error;
      return res.status(200).json({ ok: true, archived: data });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('API error:', err);
    return res.status(500).json({ error: err.message });
  }
}
