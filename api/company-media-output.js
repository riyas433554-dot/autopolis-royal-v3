import { randomUUID, timingSafeEqual } from 'node:crypto';
import supabase from './db-client.js';
import { companyMediaOutputPath, validateCompanyMediaOutput, validateCompanyMediaOutputPath } from './company-media-output-core.js';

const BUCKET = 'autopolis-company-media-output';
const MAX_SIGNED_URL_SECONDS = 86400;

function authorizedWorker(req) {
  const expected = String(process.env.MEDIA_TOOL_WORKER_TOKEN || '');
  const header = String(req.headers?.authorization || '');
  const supplied = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function verifyTask(taskId, companyId) {
  const { data, error } = await supabase.from('tasks').select('id,company_id')
    .eq('id', taskId).maybeSingle();
  if (error) throw error;
  if (!data || Number(data.company_id) !== companyId) throw new Error('Task/company ownership mismatch');
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!authorizedWorker(req)) return res.status(401).json({ error: 'Media worker token required' });

  try {
    const action = String(req.body?.action || '');
    if (!['upload_url','complete','download_url'].includes(action)) return res.status(400).json({ error: 'Unsupported media output action' });
    const meta = validateCompanyMediaOutput(req.body || {});
    await verifyTask(meta.task_id, meta.company_id);

    if (action === 'upload_url') {
      const path = companyMediaOutputPath({
        companyId: meta.company_id, taskId: meta.task_id, jobId: meta.job_id, uploadId: randomUUID(),
      });
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: false });
      if (error) throw error;
      const storageBase = String(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
      const signedUrl = new URL(data.signedUrl, storageBase);
      if (signedUrl.protocol !== 'https:' || signedUrl.origin !== new URL(storageBase).origin) throw new Error('Storage returned an invalid signed upload URL');
      return res.status(201).json({ ok: true, bucket: BUCKET, path, token: data.token, signed_url: signedUrl.toString() });
    }

    const path = validateCompanyMediaOutputPath(req.body.path, meta);
    if (action === 'complete') {
      const slash = path.lastIndexOf('/');
      const folder = path.slice(0, slash);
      const filename = path.slice(slash + 1);
      const { data: objects, error: listError } = await supabase.storage.from(BUCKET).list(folder, { search: filename, limit: 20 });
      if (listError) throw listError;
      const object = Array.isArray(objects) ? objects.find(item => item.name === filename && item.id) : null;
      if (!object) return res.status(409).json({ error: 'Uploaded output object was not found' });
      const storedSize = Number(object.metadata?.size || 0);
      if (storedSize !== meta.size_bytes || storedSize > 100 * 1024 * 1024) {
        return res.status(409).json({ error: 'Stored output size does not match worker receipt' });
      }
    }
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, MAX_SIGNED_URL_SECONDS);
    if (error || !data?.signedUrl) throw error || new Error('Could not create private output download URL');
    const storageBase = String(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
    const signedUrl = new URL(data.signedUrl, storageBase);
    if (signedUrl.protocol !== 'https:' || signedUrl.origin !== new URL(storageBase).origin) throw new Error('Storage returned an invalid signed download URL');
    return res.status(200).json({
      ok: true, path, signed_url: signedUrl.toString(), expires_in_seconds: MAX_SIGNED_URL_SECONDS,
      size_bytes: meta.size_bytes, sha256: meta.sha256,
    });
  } catch (error) {
    return res.status(400).json({ error: String(error?.message || error).slice(0, 300) });
  }
}
