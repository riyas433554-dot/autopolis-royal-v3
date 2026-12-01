import { timingSafeEqual } from 'node:crypto';

const VISIBILITY_TIMEOUT_SECONDS = 900;
const MAX_BATCH_SIZE = 1;

function validToken(auth, expected) {
  if (!expected || !auth) return false;
  const actual = Buffer.from(String(auth));
  const wanted = Buffer.from('Bearer ' + expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}

function validMessageId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function createVideoRenderQueueHandler({
  supabaseClient,
  env = process.env,
  logger = console,
} = {}) {
  if (!supabaseClient || typeof supabaseClient.rpc !== 'function') {
    throw new TypeError('supabaseClient with rpc() is required');
  }

  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!validToken(req.headers?.authorization, String(env.VIDEO_RENDERER_TOKEN || '').trim())) {
      return res.status(401).json({ error: 'Renderer queue token required' });
    }

    const action = String(req.body?.action || '').trim().toLowerCase();
    try {
      if (action === 'claim') {
        const { data, error } = await supabaseClient.rpc('autopolis_claim_video_render', {
          p_visibility_timeout_seconds: VISIBILITY_TIMEOUT_SECONDS,
          p_batch_size: MAX_BATCH_SIZE,
        });
        if (error) throw error;
        const message = Array.isArray(data) && data.length ? data[0] : null;
        return res.status(200).json({ ok: true, message });
      }

      const messageId = validMessageId(req.body?.message_id);
      if (!messageId) return res.status(400).json({ error: 'A valid message_id is required' });

      if (action === 'heartbeat') {
        const { data, error } = await supabaseClient.rpc('autopolis_heartbeat_video_render', {
          p_message_id: messageId,
          p_visibility_timeout_seconds: VISIBILITY_TIMEOUT_SECONDS,
        });
        if (error) throw error;
        return res.status(200).json({ ok: true, extended: data === true });
      }

      if (action === 'ack') {
        const { data, error } = await supabaseClient.rpc('autopolis_ack_video_render', {
          p_message_id: messageId,
        });
        if (error) throw error;
        return res.status(200).json({ ok: true, acknowledged: data === true });
      }

      return res.status(400).json({ error: 'Unsupported queue action' });
    } catch (error) {
      logger.error('Durable video render queue operation failed:', String(error?.message || error).slice(0, 300));
      return res.status(503).json({ error: 'Durable render queue is temporarily unavailable' });
    }
  };
}
