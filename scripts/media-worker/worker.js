import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const API = String(process.env.MEDIA_WORKER_API || '').replace(/\/$/, '');
const TOKEN = String(process.env.MEDIA_TOOL_WORKER_TOKEN || '');
const IMAGE = String(process.env.MEDIA_SANDBOX_IMAGE || 'autopolis-media-sandbox:local');
const MAX_LOG = 60000, MAX_OUTPUT_FILES = 20, MAX_OUTPUT_BYTES = 100 * 1024 * 1024;

function validateStorageUrl(value, expectedPathPrefix) {
  let parsed;
  try { parsed = new URL(String(value || '')); } catch { throw new Error('Malformed private storage URL'); }
  const expectedHost = String(process.env.MEDIA_WORKER_STORAGE_HOST || 'ndktfnkwghcvqpunsary.supabase.co').toLowerCase();
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== expectedHost ||
      !parsed.pathname.startsWith(expectedPathPrefix)) throw new Error('Private storage URL host/path is not allowlisted');
  return parsed.href;
}
function safePath(value) {
  const p = String(value || '').replaceAll('\\', '/'), segments = p.split('/');
  if (!p || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || segments.some(x => !x || x === '.' || x === '..' || x.startsWith('.'))) throw new Error('Unsafe project/output path');
  return segments.join('/');
}
async function apiJson(action, body = {}) {
  const response=await fetch(API,{method:'POST',headers:{authorization:'Bearer '+TOKEN,'content-type':'application/json'},
    body:JSON.stringify({action,...body}),signal:AbortSignal.timeout(30000)});
  const data=await response.json().catch(()=>({}));
  if(!response.ok) throw new Error('Worker API HTTP '+response.status+': '+String(data.error||'failed').slice(0,300));
  return data;
}
function run(command,args,options={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{...options,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';
    child.stdout.on('data',b=>{stdout=(stdout+b.toString()).slice(-MAX_LOG);});
    child.stderr.on('data',b=>{stderr=(stderr+b.toString()).slice(-MAX_LOG);});
    child.on('error',reject);child.on('close',code=>resolve({code,stdout,stderr}));
  });
}
function mime(p) {
  const ext=path.extname(p).toLowerCase();
  return ({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.mp4':'video/mp4','.wav':'audio/wav','.mp3':'audio/mpeg','.json':'application/json','.txt':'text/plain','.md':'text/markdown'})[ext]||'application/octet-stream';
}
async function collectFiles(root,dir=root,items=[]) {
  for(const entry of await readdir(dir,{withFileTypes:true})) {
    const full=path.join(dir,entry.name);if(entry.isSymbolicLink()) continue;
    if(entry.isDirectory()) await collectFiles(root,full,items);else if(entry.isFile()) items.push(full);
  }return items;
}
async function writeProject(job,root) {
  const files=Array.isArray(job.project_files)?job.project_files:[];
  if(files.length>20) throw new Error('Input bundle file limit exceeded');
  let bytes=0;
  for(const file of files) {
    const rel=safePath(file.path),content=String(file.content||'');bytes+=Buffer.byteLength(content);
    if(bytes>500000) throw new Error('Input bundle byte limit exceeded');
    const target=path.resolve(root,rel);if(!target.startsWith(root+path.sep)) throw new Error('Input path escaped workspace');
    await mkdir(path.dirname(target),{recursive:true});await writeFile(target,content,{encoding:'utf8',mode:0o600});
  }
}
async function downloadInputAssets(job,root) {
  const assets=Array.isArray(job.input_assets)?job.input_assets:[];
  if(assets.length>10)throw new Error('Input asset count exceeds 10');
  const projectPrefix=job.project_path?safePath(job.project_path)+'/':'';
  let total=0;
  for(const asset of assets) {
    const rel=safePath(projectPrefix+safePath(asset.relative_path)),target=path.resolve(root,rel);
    if(!target.startsWith(root+path.sep))throw new Error('Input asset path escaped workspace');
    const size=Number(asset.size_bytes);
    if(!Number.isSafeInteger(size)||size<1||size>50*1024*1024)throw new Error('Private input asset exceeds 50 MB limit');
    total+=size;if(total>200*1024*1024)throw new Error('Private input assets exceed 200 MB total');
    const url=validateStorageUrl(asset.signed_url,'/storage/v1/object/sign/autopolis-media-tool-inputs/');
    const response=await fetch(url,{signal:AbortSignal.timeout(120000)});
    if(!response.ok)throw new Error('Private input asset download failed HTTP '+response.status);
    const bytes=Buffer.from(await response.arrayBuffer());
    if(bytes.length!==size)throw new Error('Private input asset size mismatch for '+String(asset.file_name||'asset'));
    await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes,{mode:0o600});
  }
}
async function docker(job,root,out,args,timeoutMs=600000) {
  const dockerArgs=['run','--rm','--network','none','--memory','3g','--cpus','1.5','--pids-limit','256',
    '--security-opt','no-new-privileges','--cap-drop','ALL','--read-only',
    '--tmpfs','/tmp:rw,noexec,nosuid,size=512m','--tmpfs','/home/worker:rw,noexec,nosuid,size=256m',
    '--mount','type=bind,src='+path.resolve(root)+',dst=/work,rw','--mount','type=bind,src='+path.resolve(out)+',dst=/out,rw',
    '--user',String(process.getuid())+':'+String(process.getgid()),'-e','HOME=/tmp','-e','XDG_CONFIG_HOME=/tmp/config',IMAGE,...args];
  const result=await run('docker',dockerArgs,{timeout:timeoutMs});
  if(result.code!==0) throw new Error((result.stderr||result.stdout||'sandbox command failed').slice(-4000));
  return {stdout:result.stdout,stderr:result.stderr};
}
function projectRoot(job,root) {
  const p=String(job.project_path||'').trim(),base=p?path.resolve(root,safePath(p)):root;
  if(!base.startsWith(root)) throw new Error('Project path escaped workspace');return base;
}
async function execute(job,root,out) {
  const action=String(job.action||''),project=projectRoot(job,root);
  if(action.startsWith('godot_')) {
    if(!(await stat(path.join(project,'project.godot'))).isFile()) throw new Error('Godot project.godot missing');
    const p='/work'+(job.project_path?'/'+safePath(job.project_path):'');
    const imported=await docker(job,root,out,['godot','--headless','--path',p,'--editor','--quit']);
    let logs=imported.stdout+imported.stderr;
    if(action==='godot_test') {const launched=await docker(job,root,out,['godot','--headless','--path',p,'--quit-after','120']);logs+=launched.stdout+launched.stderr;}
    if(action==='godot_export') {
      const presetText=await readFile(path.join(project,'export_presets.cfg'),'utf8').catch(()=> '');
      const match=presetText.match(/name="([^"]+)"/);if(!match) throw new Error('Godot export requires export_presets.cfg with a named preset');
      await docker(job,root,out,['godot','--headless','--path',p,'--export-release',match[1],'/out/exported']);
    }
    return {message:'Godot import '+(action==='godot_test'?'and headless launch ':'')+'passed',logs:logs.slice(-MAX_LOG)};
  }
  if(action.startsWith('blender_')||action==='cgi_render'||action==='vfx_composite') {
    const candidates=await collectFiles(root),blend=candidates.find(f=>f.toLowerCase().endsWith('.blend')),
      script=candidates.find(f=>f.toLowerCase().endsWith('.py'));
    if(!blend&&!script) throw new Error('Blender requires a private .blend file or a procedural .py scene script');
    const source=blend||script,rel='/work/'+path.relative(root,source).split(path.sep).join('/');
    const loadArgs=blend?['--background',rel]:['--background','--python',rel];
    if(action==='blender_validate') {
      const result=await docker(job,root,out,[...loadArgs,'--python-expr',"import bpy; print('AUTOPOLIS_BLEND_SCENES', len(bpy.data.scenes))"]);
      return {message:'Blender scene source loaded and validated',logs:(result.stdout+result.stderr).slice(-MAX_LOG)};
    }
    if(action==='blender_export') {
      const result=await docker(job,root,out,[...loadArgs,'--python-expr',"import bpy; bpy.ops.export_scene.gltf(filepath='/out/export.glb', export_format='GLB')"],900000);
      return {message:'Blender GLB export completed',logs:(result.stdout+result.stderr).slice(-MAX_LOG)};
    }
    const result=await docker(job,root,out,[...loadArgs,'--render-output','/out/frame_','--render-format','PNG','-f','1'],900000);
    if(action==='vfx_composite') {
      const frames=await collectFiles(out),image=frames.find(f=>/frame_\d+\.png$/i.test(f));
      if(!image) throw new Error('Blender did not produce a PNG frame for VFX composite');
      const imageRel='/out/'+path.basename(image);
      const composite=await docker(job,root,out,['ffmpeg','-hide_banner','-loglevel','error','-y','-loop','1','-framerate','24','-i',imageRel,
        '-t','3','-vf','drawbox=x=24:y=24:w=240:h=64:color=white@0.12:t=fill','-c:v','libx264','-pix_fmt','yuv420p','/out/vfx-composite.mp4'],900000);
      return {message:'Blender frame render and FFmpeg VFX composite encode completed',logs:(result.stdout+result.stderr+composite.stdout+composite.stderr).slice(-MAX_LOG)};
    }
    return {message:'Blender frame render completed',logs:(result.stdout+result.stderr).slice(-MAX_LOG)};
  }
  if(action==='ffmpeg_probe'||action==='ffmpeg_transcode') {
    const candidates=await collectFiles(root),mediaExts=new Set(['.mp4','.mov','.mkv','.webm','.wav','.mp3','.ogg','.flac','.aac','.m4a','.avi','.mpeg','.mpg']);
    const requested=Array.isArray(job.input_paths)?job.input_paths:[];
    let input=null;
    for(const raw of requested) {
      const rel=safePath(raw),projectPrefix=job.project_path?safePath(job.project_path)+'/':'';
      for(const candidate of [path.resolve(root,projectPrefix+rel),path.resolve(root,rel)]) {
        if(!candidate.startsWith(root+path.sep))continue;
        try{if((await stat(candidate)).isFile()){input=candidate;break;}}catch{}
      }
      if(input)break;
    }
    if(!input)input=candidates.find(f=>mediaExts.has(path.extname(f).toLowerCase()));
    if(!input) throw new Error('FFmpeg action requires a private uploaded media input asset; attach a video/audio file to the task and set its exact input_path');
    const rel='/work/'+path.relative(root,input).split(path.sep).join('/');
    if(action==='ffmpeg_probe') {
      const result=await docker(job,root,out,['ffprobe','-v','error','-show_streams','-show_format','-of','json',rel]);
      await writeFile(path.join(out,'probe.json'),result.stdout);return {message:'ffprobe completed',logs:result.stdout.slice(-MAX_LOG)};
    }
    const result=await docker(job,root,out,['ffmpeg','-hide_banner','-y','-i',rel,'-c:v','libx264','-preset','veryfast','-c:a','aac','/out/transcoded.mp4'],900000);
    return {message:'FFmpeg transcode completed',logs:(result.stdout+result.stderr).slice(-MAX_LOG)};
  }
  if(action==='sfx_generate') {
    const rate=44100,frames=Math.floor(rate*0.8),dataBytes=frames*2,buffer=Buffer.alloc(44+dataBytes);
    buffer.write('RIFF',0);buffer.writeUInt32LE(36+dataBytes,4);buffer.write('WAVE',8);buffer.write('fmt ',12);
    buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);buffer.writeUInt32LE(rate,24);
    buffer.writeUInt32LE(rate*2,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(dataBytes,40);
    for(let i=0;i<frames;i++){const env=1-i/frames;buffer.writeInt16LE(Math.round(9000*env*Math.sin(2*Math.PI*660*i/rate)),44+i*2);}
    await writeFile(path.join(out,'generated-sfx.wav'),buffer);
    return {message:'Deterministic original SFX generated',logs:'0.8s mono 44.1kHz PCM WAV.'};
  }
  throw new Error('Action is not supported by this sandbox worker: '+action);
}
async function uploadArtifacts(job,out) {
  const files=await collectFiles(out);if(files.length>MAX_OUTPUT_FILES) throw new Error('Output artifact count exceeds 20');
  let total=0;const receipts=[];
  for(const file of files) {
    const rel=safePath(path.relative(out,file).split(path.sep).join('/')),bytes=await readFile(file);total+=bytes.length;
    if(bytes.length>50*1024*1024) throw new Error('Single artifact exceeds 50 MB private bucket limit');
    if(total>MAX_OUTPUT_BYTES) throw new Error('Output artifacts exceed 100 MB total');
    const digest=createHash('sha256').update(bytes).digest('hex');
    const signed=await apiJson('upload_url',{job_id:job.id,lease_token:job.lease_token,path:rel,mime_type:mime(rel)});
    const signedUrl=validateStorageUrl(signed.signed_url,'/storage/v1/object/upload/sign/autopolis-media-tool-artifacts/');
    const response=await fetch(signedUrl,{method:'PUT',headers:{'content-type':mime(rel),'x-upsert':'false'},body:bytes,signal:AbortSignal.timeout(120000)});
    if(!response.ok) throw new Error('Private artifact upload failed HTTP '+response.status);
    receipts.push({object_path:signed.object_path,path:rel,mime_type:mime(rel),size_bytes:bytes.length,sha256:digest});
  }return receipts;
}
async function processOne(workerIndex) {
  const claim=await apiJson('claim',{worker_id:'github-runner-'+process.env.GITHUB_RUN_ID+'-'+workerIndex}),job=claim.job;
  if(!job) return false;
  const base=await mkdtemp(path.join(tmpdir(),'autopolis-media-')),root=path.join(base,'work'),out=path.join(base,'out');
  await mkdir(root);await mkdir(out);
  let status='failed',result={},artifacts=[],error='';const start=Date.now();
  try {await writeProject(job,root);await downloadInputAssets(job,root);result=await execute(job,root,out);artifacts=await uploadArtifacts(job,out);status='succeeded';}
  catch(e){error=String(e?.message||e).slice(0,1000);result={message:'Sandbox job failed',logs:error};}
  const receipt={runner:'github-actions-ephemeral',sandbox_image:IMAGE,action:job.action,elapsed_ms:Date.now()-start,
    sandbox_network:'disabled',container_memory_limit_bytes:3*1024*1024*1024,artifact_count:artifacts.length};
  await apiJson('complete',{job_id:job.id,lease_token:job.lease_token,status,result,artifacts,receipt,error});
  console.log(JSON.stringify({job_id:job.id,status,elapsed_ms:receipt.elapsed_ms,artifact_count:artifacts.length,error:error||undefined}));
  return true;
}
async function slot(index,maxJobs) {let processed=0;while(processed<maxJobs){if(!await processOne(index))break;processed++;}return processed;}
async function main() {
  if(!API||!TOKEN) throw new Error('MEDIA_WORKER_API and MEDIA_TOOL_WORKER_TOKEN are required');
  const slots=Math.max(1,Math.min(4,Number(process.env.MEDIA_WORKER_SLOTS||4))),maxJobs=Math.max(1,Math.min(4,Number(process.env.MEDIA_WORKER_MAX_JOBS||3)));
  const results=await Promise.all(Array.from({length:slots},(_,i)=>slot(i+1,maxJobs)));
  console.log('MEDIA_WORKER_DRAIN_COMPLETE',JSON.stringify({slots,maxJobs,processed:results.reduce((a,b)=>a+b,0)}));
}
main().catch(error=>{console.error(String(error?.stack||error));process.exitCode=1;});
