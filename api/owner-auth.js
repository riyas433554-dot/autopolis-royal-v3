const INTERNAL_TOKEN_ROUTES = new Set([
  'agent-run',
  'eccimport',
  'execution-report',
  'lifecycle',
  'video-render-callback',
  'video-render-publish',
  'video-render-retry',
  'video-render-storage',
  'youtube-publish',
]);

// These handlers enforce owner-token checks for private artifacts while
// intentionally allowing explicitly public deliverable reads.
const PUBLIC_ARTIFACT_GUARDED_ROUTES = new Set([
  'deliverable-files',
  'download-deliverable',
  'outputs',
]);

export function isRequestAuthExempt(pathname, handlerName) {
  if (INTERNAL_TOKEN_ROUTES.has(handlerName) || PUBLIC_ARTIFACT_GUARDED_ROUTES.has(handlerName)) return true;
  return /^\/api\/oauth\/(?:meta|youtube)\/callback$/.test(String(pathname || ''));
}

export async function authorizeOwnerRequest(req, supabaseClient, env = process.env) {
  const authorization = String(req?.headers?.authorization || '');
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1].trim()) {
    return { ok: false, status: 401, error: 'Sign in with the configured Autopolis owner account.' };
  }

  let data, error;
  try {
    ({ data, error } = await supabaseClient.auth.getUser(match[1].trim()));
  } catch {
    return { ok: false, status: 401, error: 'Invalid or expired sign-in session.' };
  }
  const user = data?.user;
  if (error || !user) {
    return { ok: false, status: 401, error: 'Invalid or expired sign-in session.' };
  }

  const ownerId = String(env.AUTOPOLIS_OWNER_USER_ID || '').trim();
  const ownerEmail = String(env.AUTOPOLIS_OWNER_EMAIL || '').trim().toLowerCase();
  if (!ownerId && !ownerEmail) {
    return { ok: false, status: 503, error: 'Owner API authentication is not configured. Set AUTOPOLIS_OWNER_USER_ID or AUTOPOLIS_OWNER_EMAIL.' };
  }
  if (ownerId && user.id !== ownerId) {
    return { ok: false, status: 403, error: 'This account is not authorized to operate Autopolis.' };
  }
  if (ownerEmail && String(user.email || '').trim().toLowerCase() !== ownerEmail) {
    return { ok: false, status: 403, error: 'This account is not authorized to operate Autopolis.' };
  }
  if (ownerEmail && !user.email_confirmed_at) {
    return { ok: false, status: 403, error: 'The configured owner email must be verified.' };
  }

  return { ok: true, user };
}
