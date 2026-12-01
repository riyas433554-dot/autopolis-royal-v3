import { spawnSync } from 'node:child_process';
const env={...process.env};
for(const key of Object.keys(env)){
  if(/^(SUPABASE_|HERMES_|VIDEO_RENDERER_|AUTOPOLIS_|RENDER_WORKER_)/.test(key)||key==='NEXT_PUBLIC_SUPABASE_URL') delete env[key];
}
process.stdout.write('PRIVATE_RENDER_E2E_ENV_STRIPPED=SUPABASE_*,HERMES_*,VIDEO_RENDERER_*,AUTOPOLIS_*,NEXT_PUBLIC_SUPABASE_URL\n');
const result=spawnSync(process.execPath,['--test','tests/video-render-callback-e2e.test.js'],{cwd:process.cwd(),env,shell:false,timeout:60000,encoding:'utf8'});
if(result.stdout)process.stdout.write(result.stdout);
if(result.stderr)process.stderr.write(result.stderr);
if(result.error)throw result.error;
process.exitCode=result.status??1;
