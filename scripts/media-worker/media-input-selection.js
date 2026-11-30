import path from 'node:path';

function safeRelative(value) {
  const normalized=String(value||'').replaceAll('\\\\','/');
  const segments=normalized.split('/');
  if(!normalized||normalized.startsWith('/')||/^[a-zA-Z]:/.test(normalized)||
     segments.some(segment=>!segment||segment==='.'||segment==='..'||segment.startsWith('.'))) return null;
  return segments.join('/');
}

export function selectMediaInput(candidates, requestedPaths, workspaceRoot, projectPath='') {
  const root=path.resolve(workspaceRoot);
  const project=projectPath?safeRelative(projectPath):'';
  if(projectPath&&!project)return null;
  const requested=Array.isArray(requestedPaths)?requestedPaths:[];
  if(!requested.length)return null;
  const available=new Set((Array.isArray(candidates)?candidates:[]).map(file=>path.resolve(file)));
  for(const raw of requested) {
    const rel=safeRelative(raw);
    if(!rel)continue;
    const projectPrefix=project?project+'/':'';
    for(const candidate of [path.resolve(root,projectPrefix+rel),path.resolve(root,rel)]) {
      if(!candidate.startsWith(root+path.sep))continue;
      if(available.has(candidate))return candidate;
    }
  }
  return null;
}
