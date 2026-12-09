function splitAllowlist(value) {
  return String(value || '').split(',').map(item => item.trim()).filter(Boolean);
}

export function createOwnerAuthorizer({ supabaseClient, env = process.env }) {
  const ownerIds = new Set(splitAllowlist(env.AUTOPOLIS_OWNER_USER_IDS));
  const ownerEmails = new Set(splitAllowlist(env.AUTOPOLIS_OWNER_EMAILS).map(value => value.toLowerCase()));
  const internalToken = String(env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '');

  return async function authorizeOwner(req, { allowInternalToken = true } = {}) {
    const authorization = req.headers?.authorization || req.headers?.Authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(String(authorization));

    if (allowInternalToken && internalToken && match?.[1] === internalToken) {
      return { ok: true, authType: 'internal', user: null };
    }

    if (!match?.[1]) {
      return { ok: false, status: 401, error: 'Owner sign-in required' };
    }

    try {
      const { data, error } = await supabaseClient.auth.getUser(match[1]);
      const user = data?.user;
      if (error || !user) {
        return { ok: false, status: 401, error: 'Invalid or expired sign-in session' };
      }

      if (ownerIds.size === 0 && ownerEmails.size === 0) {
        return {
          ok: false,
          status: 503,
          error: 'Owner access is not configured. Set AUTOPOLIS_OWNER_USER_IDS or AUTOPOLIS_OWNER_EMAILS.',
        };
      }

      const idAllowed = ownerIds.has(String(user.id || ''));
      const emailVerified = Boolean(user.email_confirmed_at);
      const emailAllowed = emailVerified && ownerEmails.has(String(user.email || '').toLowerCase());
      if (!idAllowed && !emailAllowed) {
        return { ok: false, status: 403, error: 'Owner access required' };
      }

      return { ok: true, authType: 'supabase', user };
    } catch {
      return { ok: false, status: 503, error: 'Could not verify owner session. Please retry.' };
    }
  };
}
