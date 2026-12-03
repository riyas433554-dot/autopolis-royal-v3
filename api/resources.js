import supabase from './db-client.js';
import { filterVisibleReferenceResources, isResourceOwner, RESOURCE_BUCKET } from './resource-file-policy.js';
import { normalizeReferenceCategory, normalizeReferenceTags, REFERENCE_TYPES } from './reference-taxonomy.js';

export function createResourcesHandler({ client = supabase, env = process.env, logger = console } = {}) {
  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();
    try {
      if (req.method === 'GET') {
        const ownerCanReadFiles = isResourceOwner(req, env);
        const { data, error } = await client.from('resources').select('*').order('id', { ascending: false }).limit(120);
        if (error) throw error;
        const visibleResources = filterVisibleReferenceResources(data, ownerCanReadFiles);
        const resources = await Promise.all(visibleResources.map(async item => {
          const { storage_path: storagePath, ...metadata } = item;
          if (!storagePath) return metadata;
          if (!ownerCanReadFiles) return { ...metadata, is_private_file: true, file_url: null };
          const { data: signed, error: signError } = await client.storage.from(RESOURCE_BUCKET).createSignedUrl(storagePath, 300);
          return { ...metadata, is_private_file: true, file_url: signError ? null : signed?.signedUrl || null };
        }));
        return res.status(200).json(resources);
      }
      if (req.method === 'POST') {
        if (!isResourceOwner(req, env)) return res.status(401).json({ error: 'Owner lifecycle token required to add reference links' });
        const { title, url, type, tags, category, subcategory, description, attribution, license, reference_kind, version_label } = req.body || {};
        if (typeof title !== 'string' || !title.trim()) return res.status(400).json({ error: 'title required' });
        const normalizedUrl = String(url || '').trim();
        if (normalizedUrl) {
          try {
            const parsed = new URL(normalizedUrl);
            if (parsed.protocol !== 'https:') return res.status(400).json({ error: 'Reference links must use HTTPS' });
          } catch { return res.status(400).json({ error: 'Enter a valid HTTPS URL' }); }
        }
        const allowedTypes = new Set(['reference', 'asset', 'link', 'guide', 'dataset']);
        const resourceType = allowedTypes.has(type) ? type : 'reference';
        const normalizedKind = REFERENCE_TYPES.includes(reference_kind) ? reference_kind : (resourceType === 'link' ? 'website' : 'other');
        const { data, error } = await client.from('resources').insert({
          title: title.trim().slice(0, 180), url: normalizedUrl, type: resourceType,
          tags: normalizeReferenceTags(tags).join(', '), category: normalizeReferenceCategory(category),
          subcategory: String(subcategory || '').trim().slice(0, 100) || null,
          description: String(description || '').trim().slice(0, 2000) || null,
          attribution: String(attribution || '').trim().slice(0, 250) || null,
          license: String(license || '').trim().slice(0, 120) || null,
          reference_kind: normalizedKind,
          version_label: String(version_label || '').trim().slice(0, 80) || null,
          reference_status: 'active', added_by: 'Owner',
        }).select().single();
        if (error) throw error;
        await client.from('activity').insert({
          type: 'event',
          title: 'Owner added a resource: ' + data.title,
          building_slug: 'grand-library',
          detail: data.type + ' · ' + (data.tags || 'no tags') + ' · Store 1 of the Resource Library',
        });
        return res.status(201).json(data);
      }
      if (req.method === 'DELETE') {
        if (!isResourceOwner(req, env)) return res.status(401).json({ error: 'Owner lifecycle token required to delete reference resources' });
        const id = Number(req.body?.id);
        if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Valid resource id required' });
        const { data: resource, error: readError } = await client.from('resources').select('id,storage_path').eq('id', id).maybeSingle();
        if (readError) throw readError;
        if (!resource) return res.status(404).json({ error: 'Resource not found' });
        if (resource.storage_path) {
          const { error: storageError } = await client.storage.from(RESOURCE_BUCKET).remove([resource.storage_path]);
          if (storageError) throw storageError;
        }
        const { error } = await client.from('resources').delete().eq('id', id);
        if (error) throw error;
        return res.status(200).json({ ok: true });
      }
      return res.status(405).json({ error: 'Method not allowed' });
    } catch (err) {
      logger.error('Resources API error:', err);
      return res.status(500).json({ error: 'Resource operation failed' });
    }
  };
}

export default createResourcesHandler();
