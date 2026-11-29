import supabase from './db-client.js';
import { validateCompanyReadyReview } from './company-fleet-review-policy.js';

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function isOwner(req) {
  const token = process.env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN;
  return Boolean(req.ownerAuthenticated || (token && req.headers?.authorization === 'Bearer ' + token));
}

async function fetchAllRows(table, select, configure) {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; offset < 50000; offset += pageSize) {
    let query = supabase.from(table).select(select);
    if (configure) query = configure(query);
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return { data: rows, error: null };
  }
  return { data: null, error: new Error('Company review data exceeded safe paging limit') };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!isOwner(req)) return res.status(401).json({ error: 'Unauthorized' });

  if (req.method === 'GET') {
    const [{ data: roster, error: rosterError }, { data: members, error: membersError }, { data: tasks, error: tasksError }] = await Promise.all([
      supabase.from('company_fleet_roster').select('*,company:companies(id,name,building_slug,industry)').order('company_id'),
      fetchAllRows('company_members', 'company_id,agent_id', query => query.eq('is_active', true)),
      fetchAllRows('tasks', 'company_id,status'),
    ]);
    if (rosterError || membersError || tasksError) {
      return res.status(500).json({ error: 'Could not load company fleet review' });
    }
    const memberCounts = new Map();
    for (const row of members || []) memberCounts.set(row.company_id, (memberCounts.get(row.company_id) || 0) + 1);
    const taskCounts = new Map();
    for (const row of tasks || []) {
      if (!row.company_id) continue;
      const count = taskCounts.get(row.company_id) || { total: 0, done: 0, errors: 0 };
      count.total++;
      if (row.status === 'done') count.done++;
      if (row.status === 'error' || row.status === 'failed') count.errors++;
      taskCounts.set(row.company_id, count);
    }
    return res.status(200).json((roster || []).map(row => ({
      ...row,
      active_members: memberCounts.get(row.company_id) || 0,
      tasks: taskCounts.get(row.company_id) || { total: 0, done: 0, errors: 0 },
    })));
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (req.body?.action !== 'review_company') return res.status(400).json({ error: 'action must be review_company' });
  const companyId = positiveInteger(req.body.company_id);
  if (!companyId) return res.status(400).json({ error: 'Valid company_id required' });
  const status = req.body.review_status;
  if (!['ready', 'reviewed_with_gaps'].includes(status)) {
    return res.status(400).json({ error: 'review_status must be ready or reviewed_with_gaps' });
  }

  let review = req.body.review;
  if (status === 'ready') {
    const validation = validateCompanyReadyReview(review);
    if (!validation.ok) return res.status(409).json({ error: validation.error });
    review = validation.review;
  } else {
    if (!review || typeof review.gap_summary !== 'string' || !review.gap_summary.trim() ||
        review.gap_summary.length > 2000 || !Array.isArray(review.remediation) ||
        review.remediation.length < 1 || review.remediation.length > 30 ||
        review.remediation.some(item => typeof item !== 'string' || !item.trim() || item.length > 500)) {
      return res.status(400).json({ error: 'reviewed_with_gaps requires gap_summary and 1–30 bounded remediation items' });
    }
  }

  const { data: current, error: currentError } = await supabase.from('company_fleet_roster')
    .select('company_id,included').eq('company_id', companyId).maybeSingle();
  if (currentError) return res.status(500).json({ error: 'Could not read company review state' });
  if (!current || !current.included) return res.status(404).json({ error: 'Company is outside the canonical 37-company fleet' });

  const reviewedAt = new Date().toISOString();
  const { data, error } = await supabase.from('company_fleet_roster').update({
    review_status: status,
    review: { ...review, reviewed_at: reviewedAt },
    reviewed_at: reviewedAt,
    updated_at: reviewedAt,
  }).eq('company_id', companyId).select('company_id,review_status,review,reviewed_at').single();
  if (error) return res.status(500).json({ error: 'Could not save company review' });
  return res.status(200).json({ ok: true, company: data });
}
