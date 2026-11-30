import path from 'node:path';
import { stat } from 'node:fs/promises';

function safeRelative(value) {
  const normalized=String(value||'').replaceAll('\\','/');
  const segments=normalized.split('/');
  if(!normalized||normalized.startsWith('/')||/^[a-zA-Z]:/.test(normalized)||
    segments.some(segment=>!segment||segment==='.'||segment==='..'||segment.startsWith('.'))) {
    throw new Error('Unsafe media input path');
  }
  return segments.join('/');
}

export async function resolveMediaInputPath({root,projectPath='',inputPaths=[],isFile=async candidate=>{
  try{return (await stat(candidate)).isFile();}catch{return false;}
}}={}) {
  const workspace=path.resolve(String(root||''));
  const requested=Array.isArray(inputPaths)?inputPaths:[];
  if(!requested.length) throw new Error('FFmpeg action requires an attached media asset and set the exact input_path');
  const project=String(projectPath||'').trim();
  const projectPrefix=project?safeRelative(project)+'/':'';
  for(const raw of requested) {
    const relative=safeRelative(raw);
    const candidates=[path.resolve(workspace,projectPrefix+relative)];
    if(projectPrefix)candidates.push(path.resolve(workspace,relative));
    for(const candidate of candidates) {
      if(!candidate.startsWith(workspace+path.sep))continue;
      if(await isFile(candidate))return candidate;
    }
  }
  throw new Error('Exact attached FFmpeg input path was not found; check the task input_path');
}

export async function resolveBlenderScenePath({root,projectPath='',inputPaths=[],scenePaths=[]}={}) {
  const allowed=new Set((Array.isArray(scenePaths)?scenePaths:[])
    .filter(file=>/\\.(blend|py)$/i.test(String(file)))
    .map(file=>path.resolve(String(file))));
  return resolveMediaInputPath({
    root,projectPath,inputPaths,
    isFile:async candidate=>allowed.has(path.resolve(candidate)),
  });
}
