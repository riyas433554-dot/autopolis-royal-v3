import { resolveBookmarkOwner } from './bookmark-auth.js';

export function createBookmarksHandler({ supabaseClient }) {
  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();

    try {
      if (req.method === 'GET' || req.method === 'POST') {
        const identity = await resolveBookmarkOwner(req, supabaseClient);
        if (!identity.ok) return res.status(identity.status).json({ error: identity.error });

        const email = identity.owner;
        if (req.method === 'GET') {
          const { data, error } = await supabaseClient
            .from('bookmarks')
            .select('*')
            .eq('user_email', email);
          if (error) throw error;
          return res.status(200).json(data);
        }

        const { post_id } = req.body || {};
        const { data: existing, error: lookupError } = await supabaseClient
          .from('bookmarks')
          .select('*')
          .eq('post_id', post_id)
          .eq('user_email', email);
        if (lookupError) throw lookupError;
        if (existing && existing.length) {
          const { error: deleteError } = await supabaseClient
            .from('bookmarks')
            .delete()
            .eq('id', existing[0].id);
          if (deleteError) throw deleteError;
          return res.status(200).json({ saved: false });
        }

        const { data, error } = await supabaseClient
          .from('bookmarks')
          .insert({ post_id, user_email: email })
          .select()
          .single();
        if (error) throw error;
        return res.status(201).json({ saved: true, row: data });
      }

      return res.status(405).json({ error: 'Method not allowed' });
    } catch (err) {
      console.error('API error:', err);
      return res.status(500).json({ error: err.message });
    }
  };
}

