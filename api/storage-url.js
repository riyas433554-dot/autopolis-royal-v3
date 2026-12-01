export function normalizeSupabaseStorageUrl(raw, supabaseUrl) {
  const base = new URL(String(supabaseUrl || '').trim());
  if (base.protocol !== 'https:') throw new Error('Supabase Storage URL must use HTTPS');
  const value = String(raw || '').trim();
  let url;
  try {
    url = new URL(value);
  } catch {
    let path = value;
    if (path.startsWith('/object/')) path = '/storage/v1' + path;
    else if (path.startsWith('object/')) path = '/storage/v1/' + path;
    else if (path.startsWith('storage/v1/')) path = '/' + path;
    else if (!path.startsWith('/storage/v1/')) {
      while (path.startsWith('/')) path = path.slice(1);
      path = '/storage/v1/' + path;
    }
    url = new URL(path, base.origin);
  }
  if (url.origin === base.origin && url.pathname.startsWith('/object/')) {
    url.pathname = '/storage/v1' + url.pathname;
  }
  if (url.protocol !== 'https:' || url.origin !== base.origin ||
      !url.pathname.startsWith('/storage/v1/object/')) {
    throw new Error('Storage returned a signed URL outside the configured Supabase Storage origin');
  }
  return url.toString();
}
