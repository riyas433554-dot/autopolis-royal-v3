import { createHash, createHmac } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}
function hmac(key, value) {
  return createHmac('sha256', key).update(value).digest();
}
function awsEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, character =>
    '%' + character.charCodeAt(0).toString(16).toUpperCase());
}
function safeKey(key) {
  const value = String(key || '');
  const parts = value.split('/');
  if (!value.startsWith('media-tool-jobs/') || value.startsWith('/') || value.includes('\\') ||
      parts.length < 3 || !UUID.test(parts[1]) ||
      parts.some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) {
    throw new Error('Unsafe archive key');
  }
  return parts.map(awsEncode).join('/');
}
function requiredConfig(env) {
  const accountId = String(env.MEDIA_ARCHIVE_R2_ACCOUNT_ID || '').trim().toLowerCase();
  const bucket = String(env.MEDIA_ARCHIVE_R2_BUCKET || '').trim();
  const accessKeyId = String(env.MEDIA_ARCHIVE_R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env.MEDIA_ARCHIVE_R2_SECRET_ACCESS_KEY || '');
  if (!/^[a-f0-9]{32}$/.test(accountId) ||
      !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) ||
      !accessKeyId || !secretAccessKey) {
    throw new Error('Media archive R2 configuration is incomplete');
  }
  return { accountId, bucket, accessKeyId, secretAccessKey };
}

export function isR2Configured(env = process.env) {
  try { requiredConfig(env); return true; } catch { return false; }
}

export function createR2PresignedUrl({ method = 'PUT', key, env = process.env, now = new Date(), expiresSeconds = 900 } = {}) {
  const verb = String(method || '').toUpperCase();
  if (!['PUT', 'HEAD', 'GET'].includes(verb)) throw new Error('Archive presign method must be PUT, HEAD or GET');
  if (!Number.isSafeInteger(expiresSeconds) || expiresSeconds < 60 || expiresSeconds > 604800) {
    throw new Error('Archive presign expiry must be between 60 and 604800 seconds');
  }
  const objectKey = safeKey(key);
  const config = requiredConfig(env);
  const host = config.accountId + '.r2.cloudflarestorage.com';
  const region = 'auto', service = 's3';
  const date = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = date.slice(0, 8);
  const scope = day + '/' + region + '/' + service + '/aws4_request';
  const canonicalUri = '/' + awsEncode(config.bucket) + '/' + objectKey;
  const params = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', config.accessKeyId + '/' + scope],
    ['X-Amz-Date', date],
    ['X-Amz-Expires', String(expiresSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  const canonicalQuery = params
    .map(([name, value]) => [awsEncode(name), awsEncode(value)])
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, value]) => name + '=' + value)
    .join('&');
  const canonicalRequest = [verb, canonicalUri, canonicalQuery, 'host:' + host + '\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', date, scope, sha256(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + config.secretAccessKey, day), region), service), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  const url = 'https://' + host + canonicalUri + '?' + canonicalQuery + '&X-Amz-Signature=' + signature;
  return {
    method: verb,
    key: String(key),
    url,
    object_uri: 'https://' + host + '/' + awsEncode(config.bucket) + '/' + objectKey,
    expires_seconds: expiresSeconds,
  };
}
