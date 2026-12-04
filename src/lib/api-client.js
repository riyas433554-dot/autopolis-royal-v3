import { buildApiRequestOptions, getSessionAccessToken, shouldAttachSessionToken } from './api-auth.js';

export function createApiClient({ auth, fetchImpl = (...args) => fetch(...args) }) {
  return async function api(path, opts) {
    const accessToken = shouldAttachSessionToken(path, opts?.headers)
      ? await getSessionAccessToken(auth)
      : undefined;
    const res = await fetchImpl(path, buildApiRequestOptions(path, opts, accessToken));
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      throw new Error('City API unavailable (unexpected response). The database may be waking up — please retry.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || 'Request failed with status ' + res.status);
    return data;
  };
}
