import { timingSafeEqual } from 'node:crypto';
import supabase from './db-client.js';
import { resolveCompanyMediaInputs } from './media-tooling.js';

const WORKER_TOKEN = () => String(process.env.MEDIA_TOOL_WORKER_TOKEN || '').trim();

function authorizedWorker(req) {
  const expected = WORKER_TOKEN();
  const header = String(req.headers?.authorization || '');
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected), b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!authorizedWorker(req)) return res.status(401).json({ error: 'Media worker token required' });
  try {
    const taskId = Number(req.body?.task_id);
    const companyId = Number(req.body?.company_id);
    const inputPaths = req.body?.input_paths;
    if (!Number.isSafeInteger(taskId) || taskId <= 0 || !Number.isSafeInteger(companyId) || companyId <= 0 ||
        !Array.isArray(inputPaths) || inputPaths.length < 2 || inputPaths.length > 6) {
      return res.status(400).json({ error: 'Valid task/company IDs and 2–6 input_paths are required' });
    }
    const { data: task, error: taskError } = await supabase.from('tasks')
      .select('id,company_id').eq('id', taskId).maybeSingle();
    if (taskError) throw taskError;
    if (!task || Number(task.company_id) !== companyId) return res.status(404).json({ error: 'Task/company ownership mismatch' });
    const mediaInputs = await resolveCompanyMediaInputs({
      task, profile: { lifecycle_status: 'company', company_id: companyId },
      inputPaths, storageClient: supabase,
    });
    return res.status(200).json({ ok: true, media_inputs: mediaInputs, expires_in_seconds: 1800 });
  } catch (error) {
    return res.status(400).json({ error: String(error?.message || error).slice(0, 300) });
  }
}
