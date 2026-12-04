export function extractBearerToken(req) {
  const authorization = req?.headers?.authorization;
  if (typeof authorization !== 'string') return null;

  const match = authorization.trim().match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

function authUnavailable() {
  return { ok: false, user: null, status: 503, error: 'auth_unavailable' };
}

function invalidToken() {
  return { ok: false, user: null, status: 401, error: 'invalid_token' };
}

export async function authenticateSupabaseUser(req, supabaseClient) {
  const token = extractBearerToken(req);
  if (!token) {
    return { ok: false, user: null, status: 401, error: 'missing_token' };
  }

  const getUser = supabaseClient?.auth?.getUser;
  if (typeof getUser !== 'function') return authUnavailable();

  try {
    const result = await getUser.call(supabaseClient.auth, token);
    if (result?.error) {
      const status = Number(result.error.status);
      const name = String(result.error.name || '');
      if (status >= 500 || name === 'AuthRetryableFetchError' || name === 'FetchError') {
        return authUnavailable();
      }
      return invalidToken();
    }

    const user = result?.data?.user;
    if (!user || typeof user.id !== 'string' || !user.id.trim()) {
      return invalidToken();
    }

    return { ok: true, user, status: 200, error: null };
  } catch {
    return authUnavailable();
  }
}

export function hasTrustedAppRole(user, role) {
  if (typeof role !== 'string' || !role.trim()) return false;
  return user?.app_metadata?.role === role;
}
