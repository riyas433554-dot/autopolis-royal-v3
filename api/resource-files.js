import { randomUUID } from 'node:crypto';
import supabase from './db-client.js';
import { isResourceOwner, RESOURCE_BUCKET, validateResourceFile, validateUploadedResourceMetadata } from './resource-file-policy.js';
import { normalizeReferenceCategory, normalizeReferenceTags, REFERENCE_TYPES } from './reference-taxonomy.js';

export function createResourceFilesHandler({ client = supabase, env = process.env, logger = console, uuid = randomUUID } = {}) {
  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!isResourceOwner(req, env)) return res.status(401).json({ error: 'Owner lifecycle token required for reference file uploads' });

    try {
      const body = req.body || {};
      if (body.action === 'prepare') {
        const checked = validateResourceFile(body);
        if (!checked.ok) return res.status(400).json({ error: checked.error });
        const title = String(body.title || checked.file_name).trim().slice(0, 180);
        if (!title) return res.status(400).json({ error: 'Reference title required' });
        const path = 'references/' + uuid() + '-' + checked.file_name;
        const { data, error } = await client.storage.from(RESOURCE_BUCKET).createSignedUploadUrl(path, { upsert: false });
        if (error) throw error;
        return res.status(200).json({ path, token: data.token, file_name: checked.file_name, mime_type: checked.mime_type, size_bytes: checked.size_bytes, title });
      }

      if (body.action === 'complete') {
        const path = String(body.path || '');
        const pathMatch = path.match(/^references\\/[a-f0-9-]{36}-([a-zA-Z0-9._-]{1,120})$/);
        if (!pathMatch) return res.status(400).json({ error: 'Invalid uploaded file path' });
        const checked = validateResourceFile(body);
        if (!checked.ok) return res.status(400).json({ error: checked.error });
        if (pathMatch[1] !== checked.file_name) return res.status(400).json({ error: 'Uploaded path filename does not match file metadata' });
        const folder = path.slice(0, path.lastIndexOf('/'));
        const fileName = path.slice(path.lastIndexOf('/') + 1);
        const { data: entries, error: listError } = await client.storage.from(RESOURCE_BUCKET).list(folder, { search: fileName, limit: 10 });
        if (listError) throw listError;
        const uploaded = (entries || []).find(item => item.name === fileName);
        if (!uploaded) return res.status(409).json({ error: 'Upload not found in private storage; retry the upload' });
        const verifiedUpload = validateUploadedResourceMetadata(uploaded.metadata, checked);
        if (!verifiedUpload.ok) {
          await client.storage.from(RESOURCE_BUCKET).remove([path]);
          return res.status(400).json({ error: verifiedUpload.error });
        }
        const actualSize = verifiedUpload.size_bytes;
        const title = String(body.title || checked.file_name).trim().slice(0, 180);
        const { data, error } = await client.from('resources').insert({
          title, url: '', type: 'asset', tags: normalizeReferenceTags(body.tags).join(', '),
          category: normalizeReferenceCategory(body.category),
          description: String(body.description || '').trim().slice(0, 2000) || null,
          attribution: String(body.attribution || '').trim().slice(0, 250) || null,
          license: String(body.license || '').trim().slice(0, 120) || null,
          reference_kind: REFERENCE_TYPES.includes(body.reference_kind) ? body.reference_kind : 'project-file',
          subcategory: String(body.subcategory || '').trim().slice(0, 100) || null,
          version_label: String(body.version_label || '').trim().slice(0, 80) || null,
          reference_status: 'active', added_by: 'Owner', storage_path: path, file_name: checked.file_name,
          mime_type: verifiedUpload.mime_type, size_bytes: actualSize,
        }).select().single();
        if (error) {
          await client.storage.from(RESOURCE_BUCKET).remove([path]);
          throw error;
        }
        await client.from('activity').insert({
          type: 'event', title: 'Owner uploaded a reference asset: ' + title,
          building_slug: 'grand-library', detail: verifiedUpload.mime_type + ' · ' + actualSize + ' bytes · private Store 1 asset',
        });
        const { storage_path: _privatePath, ...publicMetadata } = data;
        return res.status(201).json(publicMetadata);
      }

      return res.status(400).json({ error: 'Unknown resource file action' });
    } catch (error) {
      logger.error('Resource file API error:', error);
      return res.status(500).json({ error: 'Reference file operation failed' });
    }
  };
}

export default createResourceFilesHandler();
