import { authenticateSupabaseUser, extractBearerToken } from './auth-guard.js';

export async function resolveBookmarkOwner(req, supabaseClient) {
  const authorization = req?.headers?.authorization;
  if (authorization === undefined || authorization === null || authorization === '') {
    return { ok: true, owner: 'guest', status: 200 };
  }

  if (typeof authorization !== 'string' || !extractBearerToken(req)) {
    return { ok: false, owner: null, status: 401, error: 'invalid_authorization' };
  }

  const auth = await authenticateSupabaseUser(req, supabaseClient);
  if (!auth.ok) {
    return { ok: false, owner: null, status: auth.status, error: auth.error };
  }

  const email = auth.user.email;
  if (typeof email !== 'string' || !email.trim() || !auth.user.email_confirmed_at) {
    return { ok: false, owner: null, status: 403, error: 'verified_email_required' };
  }

  return { ok: true, owner: email.trim(), status: 200 };
}
