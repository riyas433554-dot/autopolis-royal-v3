export function buildCompanyArtifactFallback({ task = {}, files = [] } = {}) {
  if (!Array.isArray(files) || files.length === 0) return '';
  const safeTitle = String(task.title || 'Company deliverable').slice(0, 240);
  const deliverableType = String(task.deliverable_type || 'other').slice(0, 40);
  const paths = files
    .filter(file => file && typeof file.path === 'string' && file.path.trim())
    .map(file => '- ' + file.path.trim().slice(0, 240) +
      (Number.isFinite(Number(file.size_bytes)) ? ' (' + Number(file.size_bytes) + ' bytes)' : ''))
    .slice(0, 30);
  if (!paths.length) return '';
  return [
    'Private company source package prepared: ' + safeTitle,
    'Deliverable type: ' + deliverableType,
    'Saved source files: ' + paths.length,
    '',
    ...paths,
    '',
    'Status: source/draft package only. No build, render, test, deployment, client delivery, or publication is claimed unless a separate verified receipt/report exists.',
    'The source files remain private for owner review.'
  ].join('\n');
};
