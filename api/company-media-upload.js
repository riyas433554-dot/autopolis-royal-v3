import { normalizeSupabaseStorageUrl } from './storage-url.js';
import { randomUUID } from 'node:crypto';
import supabase from './db-client.js';
import { authorizeOwnerRequest } from './owner-auth.js';
import { companyMediaObjectPath, validateCompanyMediaUpload } from './company-media-core.js';

const BUCKET = 'autopolis-company-media';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const auth = await authorizeOwnerRequest(req, supabase);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

  try {
    const media = validateCompanyMediaUpload(req.body || {});
    const { data: task, error: taskError } = await supabase.from('tasks')
      .select('id,company_id,status').eq('id', media.task_id).maybeSingle();
    if (taskError) throw taskError;
    if (!task || Number(task.company_id) !== media.company_id) {
      return res.status(404).json({ error: 'Task not found in the specified company' });
    }
    if (['completed','cancelled'].includes(String(task.status || '').toLowerCase())) {
      return res.status(409).json({ error: 'Cannot stage media on a completed or cancelled task' });
    }
    const storageFilename = String(media.upload_order).padStart(2, '0') + '__' + media.filename;
    const path = companyMediaObjectPath({
      companyId: media.company_id, taskId: media.task_id, uploadId: randomUUID(), filename: storageFilename,
    });
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path, { upsert: false });
    if (error) throw error;
    const storageBase = String(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
    let signedUrl;
    try { signedUrl = normalizeSupabaseStorageUrl(data.signedUrl, storageBase); }
    catch { return res.status(500).json({ error: 'Storage returned an invalid signed upload URL' }); }
    return res.status(201).json({
      ok: true,
      bucket: BUCKET,
      path,
      filename: media.filename,
      upload_order: media.upload_order,
      token: data.token,
      signed_url: signedUrl,
      expires_in_seconds: 7200,
      upload_contract: 'PUT the file bytes to signed_url with the token query parameter and matching Content-Type; never send the token in task prompts or logs.',
      size_limit_bytes: media.size_bytes,
      media_type: media.media_type,
    });
  } catch (error) {
    const message = String(error?.message || error).slice(0, 300);
    return res.status(400).json({ error: message });
  }
}
