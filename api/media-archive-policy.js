const SHA256 = /^[a-f0-9]{64}$/i;

export function isValidArchiveReceipt(receipt) {
  if (!receipt || receipt.verified !== true) return false;
  let uri;
  try { uri = new URL(String(receipt.uri || '')); } catch { return false; }
  if (uri.protocol !== 'https:' || uri.username || uri.password) return false;
  if (!SHA256.test(String(receipt.source_sha256 || '')) ||
      !SHA256.test(String(receipt.archive_sha256 || '')) ||
      receipt.source_sha256.toLowerCase() !== receipt.archive_sha256.toLowerCase()) return false;
  const sourceSize = Number(receipt.source_size_bytes);
  const archiveSize = Number(receipt.archive_size_bytes);
  if (!Number.isSafeInteger(sourceSize) || sourceSize < 1 ||
      !Number.isSafeInteger(archiveSize) || archiveSize !== sourceSize) return false;
  const verifiedAt = Date.parse(String(receipt.verified_at || ''));
  return Number.isFinite(verifiedAt) && verifiedAt > 0;
}

export function canDeleteArtifact({ retentionClass = 'final', retentionExpired = false, archiveReceipt = null } = {}) {
  if (retentionExpired !== true) return false;
  if (retentionClass === 'intermediate') return true;
  if (retentionClass !== 'final') return false;
  return isValidArchiveReceipt(archiveReceipt);
}
