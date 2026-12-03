export function shouldAttachSessionToken(path, headers) {
  const isSameOriginApiPath = typeof path === 'string' &&
    (path === '/api' || path.startsWith('/api/'));

  return isSameOriginApiPath && !new Headers(headers).has('Authorization');
}

export function buildApiRequestOptions(path, opts = {}, accessToken) {
  const headers = new Headers(opts.headers);

  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (
    shouldAttachSessionToken(path, headers) &&
    typeof accessToken === 'string' &&
    accessToken.trim()
  ) {
    headers.set('Authorization', 'Bearer ' + accessToken.trim());
  }

  return { ...opts, headers };
}

export async function getSessionAccessToken(auth) {
  if (!auth || typeof auth.getSession !== 'function') return undefined;

  try {
    const result = await auth.getSession();
    if (result?.error) return undefined;

    const token = result?.data?.session?.access_token;
    return typeof token === 'string' && token.trim() ? token : undefined;
  } catch {
    // Keep guest-compatible requests working if local auth storage is unavailable.
    return undefined;
  }
}
