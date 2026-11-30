import { normalizeArtifactPath } from './artifact-utils.js';
import { createR2PresignedUrl, isR2Configured } from './media-archive-r2.js';
import { isValidArchiveReceipt } from './media-archive-policy.js';

const BUCKET = 'autopolis-media-tool-artifacts';
const INPUT_BUCKET = 'autopolis-media-tool-inputs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIME = new Set(['application/octet-stream','application/json','image/png','image/jpeg','image/webp','video/mp4','audio/wav','audio/mpeg','text/plain','text/markdown']);

function authorized(req, env) {
  const token = String(env.MEDIA_TOOL_WORKER_TOKEN || '');
  return Boolean(token && req.headers?.authorization === 'Bearer ' + token);
}
function validJobId(value) {
  const id = String(value || '').trim();
  return UUID.test(id) ? id : null;
}
function safeOutputPath(value) {
  const path = normalizeArtifactPath(String(value || ''));
  if (path.startsWith('source/') || path.startsWith('.')) throw new Error('Invalid output path');
  return path;
}
async function ensureBucket(storage, bucket = BUCKET) {
  const { error } = await storage.getBucket(bucket);
  if (!error) return;
  const fileSizeLimit = bucket === BUCKET ? '10MB' : '50MB';
  const { error: createError } = await storage.createBucket(bucket, { public: false, fileSizeLimit });
  if (createError && !/already exists|duplicate/i.test(String(createError.message || createError))) throw createError;
}
export function createMediaToolWorkerHandler({ supabaseClient, env = process.env, logger = console } = {}) {
  if (!supabaseClient || typeof supabaseClient.rpc !== 'function') throw new TypeError('supabaseClient with rpc() is required');
  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!authorized(req, env)) return res.status(401).json({ error: 'Worker token required' });
    const action = String(req.body?.action || '');
    try {
      if (action === 'cleanup') {
        const { data: expired, error: listError } = await supabaseClient.rpc('list_expired_media_tool_storage', { p_retention_hours: 48 });
        if (listError) throw listError;
        const entries = Array.isArray(expired) ? expired : [];
        const grouped = new Map(), jobIds = new Set(), assetIds = new Set(), outputPaths = new Set();
        for (const entry of entries) {
          const bucket=String(entry?.bucket||''),objectPath=String(entry?.object_path||'');
          const prefix=bucket===BUCKET?'media-tool-jobs/':bucket===INPUT_BUCKET?'media-inputs/task-':'';
          if (!prefix || !objectPath.startsWith(prefix) || objectPath.startsWith('/') || objectPath.split('/').some(part=>!part||part==='.'||part==='..')) throw new Error('Expired storage object is outside the media worker allowlist');
          if(!grouped.has(bucket))grouped.set(bucket,new Set());grouped.get(bucket).add(objectPath);
          if(bucket===BUCKET)outputPaths.add(objectPath);
          if(entry.job_id&&validJobId(entry.job_id))jobIds.add(String(entry.job_id));if(entry.asset_id&&validJobId(entry.asset_id))assetIds.add(String(entry.asset_id));
        }
        for(const [bucket,paths] of grouped){const {error:removeError}=await supabaseClient.storage.from(bucket).remove([...paths]);if(removeError)throw removeError;}
        let marked=null;
        if(entries.length){const {data,error:markError}=await supabaseClient.rpc('mark_expired_media_tool_storage',{p_job_ids:[...jobIds],p_asset_ids:[...assetIds],p_object_paths:[...outputPaths]});if(markError)throw markError;marked=data;}
        const {data:pruned,error:pruneError}=await supabaseClient.rpc('prune_media_tool_job_history',{p_retention_days:14});if(pruneError)throw pruneError;
        return res.status(200).json({ok:true,deleted_objects:entries.length,expired_jobs:jobIds.size,expired_inputs:assetIds.size,marked,pruned_jobs:Number(pruned||0)});
      }
      if (action === 'reserve_egress') {
        const jobId=validJobId(req.body?.job_id),leaseToken=validJobId(req.body?.lease_token),bytes=Number(req.body?.bytes);
        if(!jobId||!leaseToken||!Number.isSafeInteger(bytes)||bytes<0||bytes>50*1024*1024) return res.status(400).json({error:'Invalid media input egress reservation'});
        const {data,error}=await supabaseClient.rpc('reserve_media_tool_egress',{p_job_id:jobId,p_lease_token:leaseToken,p_bytes:bytes});
        if(error)throw error;
        return res.status(200).json({ok:true,reservation:data});
      }
      if (action === 'has_work') {
        const { data, error } = await supabaseClient.rpc('has_pending_media_tool_jobs');
        if (error) throw error;
        return res.status(200).json({ ok: true, has_work: data === true });
      }
      if (action === 'claim') {
        const { data, error } = await supabaseClient.rpc('claim_media_tool_job', {
          p_worker_id: String(req.body?.worker_id || 'github-actions').slice(0, 100),
          p_lease_seconds: 3600,
        });
        if (error) throw error;
        const job = data || null;
        if (job) {
          const { data: assets, error: assetsError } = await supabaseClient.rpc('get_media_tool_task_assets_for_worker', {
            p_job_id: job.id, p_lease_token: job.lease_token,
          });
          if (assetsError) throw assetsError;
          job.input_assets = Array.isArray(assets) ? assets : [];
          if (job.input_assets.length) {
            await ensureBucket(supabaseClient.storage, INPUT_BUCKET);
            job.input_assets = await Promise.all(job.input_assets.map(async asset => {
              const { data: signed, error: signedError } = await supabaseClient.storage.from(INPUT_BUCKET)
                .createSignedUrl(String(asset.object_path || ''), 3600);
              if (signedError || !signed?.signedUrl) throw signedError || new Error('Could not sign private input asset');
              return { ...asset, signed_url: signed.signedUrl };
            }));
          }
        }
        return res.status(200).json({ ok: true, job });
      }
      if (action === 'upload_url') {
        const jobId = validJobId(req.body?.job_id), leaseToken = validJobId(req.body?.lease_token);
        if (!jobId || !leaseToken) return res.status(400).json({ error: 'Valid job_id and lease_token are required' });
        const path = safeOutputPath(req.body?.path), mime = String(req.body?.mime_type || 'application/octet-stream');
        if (!MIME.has(mime)) return res.status(400).json({ error: 'Unsupported artifact MIME type' });
        const { data: job, error: jobError } = await supabaseClient.rpc('get_media_tool_job_for_worker', { p_job_id: jobId, p_lease_token: leaseToken });
        if (jobError) throw jobError;
        if (!job) return res.status(409).json({ error: 'Job lease is expired or no longer owned by this worker' });
        await ensureBucket(supabaseClient.storage);
        const objectPath = 'media-tool-jobs/' + jobId + '/' + path;
        const { data, error } = await supabaseClient.storage.from(BUCKET).createSignedUploadUrl(objectPath, { upsert: false });
        if (error) throw error;
        if (!data?.signedUrl) throw new Error('Storage did not return a signed upload URL');
        return res.status(200).json({ ok: true, bucket: BUCKET, object_path: objectPath, signed_url: data.signedUrl, token: data.token || null });
      }
      if (action === 'archive_status') {
        return res.status(200).json({ ok: true, configured: isR2Configured(env) });
      }
      if (action === 'archive_url') {
        const jobId = validJobId(req.body?.job_id), leaseToken = validJobId(req.body?.lease_token);
        let relativePath = '';
        try { relativePath = safeOutputPath(req.body?.path); } catch { return res.status(400).json({ error: 'Invalid archive output path' }); }
        const size = Number(req.body?.size_bytes), sha256 = String(req.body?.sha256 || '');
        if (!jobId || !leaseToken || !Number.isSafeInteger(size) || size < 1 || size > 2 * 1024 * 1024 * 1024 ||
            !/^[a-f0-9]{64}$/i.test(sha256)) return res.status(400).json({ error: 'Invalid archive upload request' });
        const { data: job, error: jobError } = await supabaseClient.rpc('get_media_tool_job_for_worker', { p_job_id: jobId, p_lease_token: leaseToken });
        if (jobError) throw jobError;
        if (!job) return res.status(409).json({ error: 'Job lease expired before archive upload' });
        const key = 'media-tool-jobs/' + jobId + '/' + relativePath;
        const put = createR2PresignedUrl({ method: 'PUT', key, env });
        const head = createR2PresignedUrl({ method: 'HEAD', key, env });
        return res.status(200).json({ ok: true, key, put_url: put.url, head_url: head.url, object_uri: put.object_uri, expected_size_bytes: size, expected_sha256: sha256 });
      }
      if (action === 'complete') {
        const jobId = validJobId(req.body?.job_id), leaseToken = validJobId(req.body?.lease_token);
        if (!jobId || !leaseToken) return res.status(400).json({ error: 'Valid job_id and lease_token are required' });
        const status = String(req.body?.status || '');
        if (!['succeeded','failed'].includes(status)) return res.status(400).json({ error: 'status must be succeeded or failed' });
        const artifacts = Array.isArray(req.body?.artifacts) ? req.body.artifacts : [];
        if (artifacts.length > 10) return res.status(400).json({ error: 'Artifact receipt exceeds 10 files' });
        const artifactPrefix = 'media-tool-jobs/' + jobId + '/';
        const seenArtifacts = new Set();
        let totalSupabaseBytes = 0, totalArchiveBytes = 0;
        for (const item of artifacts) {
          const objectPath = String(item?.object_path || '');
          const suffix = objectPath.startsWith(artifactPrefix) ? objectPath.slice(artifactPrefix.length) : '';
          let safeSuffix = '';
          try { safeSuffix = safeOutputPath(suffix); } catch { return res.status(400).json({ error: 'Invalid artifact path' }); }
          const size = Number(item?.size_bytes), digest = String(item?.sha256 || '');
          const storageClass = String(item?.storage_class || 'supabase');
          if (!item || objectPath !== artifactPrefix + safeSuffix || seenArtifacts.has(objectPath) ||
              !Number.isSafeInteger(size) || size < 1 || !/^[a-f0-9]{64}$/i.test(digest)) {
            return res.status(400).json({ error: 'Invalid or out-of-scope artifact receipt' });
          }
          if (storageClass === 'archive') {
            totalArchiveBytes += size;
            const archiveReceipt = item.archive_receipt;
            if (size > 2 * 1024 * 1024 * 1024 || totalArchiveBytes > 4 * 1024 * 1024 * 1024 ||
                item.retention_class !== 'final' || !isValidArchiveReceipt(archiveReceipt) ||
                archiveReceipt.source_sha256.toLowerCase() !== digest.toLowerCase() ||
                archiveReceipt.archive_sha256.toLowerCase() !== digest.toLowerCase() ||
                Number(archiveReceipt.source_size_bytes) !== size || Number(archiveReceipt.archive_size_bytes) !== size) {
              return res.status(400).json({ error: 'Archive receipt failed checksum, size, retention or budget validation' });
            }
          } else if (storageClass === 'supabase') {
            totalSupabaseBytes += size;
            if (size > 10 * 1024 * 1024 || totalSupabaseBytes > 10 * 1024 * 1024) {
              return res.status(400).json({ error: 'Private Supabase artifact budget exceeds 10 MB/job' });
            }
          } else {
            return res.status(400).json({ error: 'Unsupported artifact storage class' });
          }
          seenArtifacts.add(objectPath);
        }
        const { data, error } = await supabaseClient.rpc('complete_media_tool_job', {
          p_job_id: jobId, p_lease_token: leaseToken, p_status: status,
          p_result: req.body?.result && typeof req.body.result === 'object' ? req.body.result : {},
          p_artifacts: artifacts, p_receipt: req.body?.receipt && typeof req.body.receipt === 'object' ? req.body.receipt : {},
          p_error: String(req.body?.error || '').slice(0, 1000),
        });
        if (error) throw error;
        if (data !== true) return res.status(409).json({ error: 'Job lease lost; completion was not accepted' });
        return res.status(200).json({ ok: true, status });
      }
      return res.status(400).json({ error: 'Unsupported worker action' });
    } catch (error) {
      logger.error('Media worker API failed:', String(error?.message || error).slice(0, 400));
      return res.status(500).json({ error: 'Media worker operation failed' });
    }
  };
}
export { validJobId, safeOutputPath };
