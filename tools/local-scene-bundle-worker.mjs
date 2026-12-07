#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { getLlmConfig, callChatCompletion, responseText } from '../api/llm-runtime.js';
import { runSceneAgent } from '../scripts/video_scene_agents.mjs';
import { assertLocalRuntime, validateSceneSource } from './local-video-agent-worker.mjs';

function argsMap(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
  }
  return out;
}
function exec(command, args, cwd, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(command + ' ' + args.join(' ') + ' failed (' + code + '): ' + (stderr || stdout).slice(-3000)));
      else resolve(stdout.trim());
    });
  });
}
function oneLine(value) { return String(value).replace(/\s+/g, ' ').trim(); }
function visionHint(model) {
  const text = JSON.stringify(model).toLowerCase();
  return /vision|multimodal|image|visual|gpt-4o|gemini|pixtral|llava|qwen.*vl|nemotron.*vl/.test(text);
}
async function verifyVision(config, imagePath) {
  const base = new URL(config.endpoint);
  base.pathname = '/v1/models';
  base.search = '';
  const response = await fetch(base, { headers: { Authorization: 'Bearer ' + config.apiKey } });
  if (!response.ok) throw new Error('FreeLLMAPI GET /v1/models failed: HTTP ' + response.status);
  const payload = await response.json();
  const models = Array.isArray(payload.data) ? payload.data : (Array.isArray(payload.models) ? payload.models : []);
  const candidates = models.filter(visionHint).map(model => model.id || model.name).filter(Boolean);
  console.log('MODEL_REGISTRY vision_hints=' + JSON.stringify(candidates) + ' total=' + models.length);
  const ext = path.extname(imagePath).toLowerCase();
  const mime = ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' })[ext];
  if (!mime) throw new Error('--vision-image must be PNG, JPG, JPEG or WEBP');
  const bytes = await fs.readFile(imagePath);
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error('Vision test image must be 1 byte–5 MiB');
  try {
    const result = await callChatCompletion(config, [{ role: 'user', content: [
      { type: 'text', text: 'Describe the main visible object and dominant colours in one concise sentence. Do not guess if you cannot inspect the image.' },
      { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + bytes.toString('base64') } }
    ] }], 256, { temperature: 0 });
    const description = responseText(result);
    if (!description || /cannot (see|view|inspect)|unable to (see|view|inspect)/i.test(description)) throw new Error('No demonstrated image understanding: ' + description);
    console.log('VISION_OK provider=' + config.provider + ' model=' + config.model + ' description=' + oneLine(description));
  } catch (error) {
    console.error('NO_VISION_MODEL: In FreeLLMAPI dashboard add an OpenAI provider API key and enable a vision-capable model. Keep the key in the dashboard/environment only.');
    throw error;
  }
}
async function dispatchAndDownload(repo, workflowRef, bundleBranch, mode, outputDir, cloneDir, startedAfter) {
  await exec('gh', ['workflow', 'run', 'video-production-e2e.yml', '--ref', workflowRef,
    '-f', 'scene_bundle_branch=' + bundleBranch, '-f', 'render_mode=' + mode], cloneDir);
  let run = null;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const raw = await exec('gh', ['run', 'list', '--workflow', 'video-production-e2e.yml', '--branch', workflowRef,
      '--limit', '20', '--json', 'databaseId,createdAt,event,status'], cloneDir);
    const runs = JSON.parse(raw || '[]');
    run = runs.find(item => item.event === 'workflow_dispatch' && Date.parse(item.createdAt) >= startedAfter);
    if (run) break;
    await delay(5000);
  }
  if (!run) throw new Error('Timed out waiting for the workflow_dispatch run ID.');
  await exec('gh', ['run', 'watch', String(run.databaseId), '--exit-status'], cloneDir, 1800000);
  await fs.mkdir(outputDir, { recursive: true });
  await exec('gh', ['run', 'download', String(run.databaseId), '--name', 'autopolis-scene-bundle-proof', '--dir', outputDir], cloneDir, 180000);
  return run;
}
async function commitPush(cloneDir, branch, message) {
  await exec('git', ['add', 'scene.py', 'shot-plan.json', 'bundle.json', 'review.json', 'review-loops'], cloneDir);
  const status = await exec('git', ['status', '--porcelain'], cloneDir);
  if (!status) return;
  await exec('git', ['commit', '-m', message], cloneDir);
  await exec('git', ['push', '-u', 'origin', branch], cloneDir, 180000);
}

async function main() {
  if (!process.env.AUTOPOLIS_LLM_API_KEY && process.env.FREELLMAPI_API_KEY) process.env.AUTOPOLIS_LLM_API_KEY = process.env.FREELLMAPI_API_KEY;
  process.env.AUTOPOLIS_LLM_BASE_URL ||= 'http://127.0.0.1:3001/v1/chat/completions';
  process.env.AUTOPOLIS_LLM_MODEL ||= 'auto';
  const config = assertLocalRuntime(getLlmConfig());
  const args = argsMap(process.argv.slice(2));
  for (const key of ['scene', 'shot-plan', 'vision-image', 'repo', 'workflow-ref', 'output']) {
    if (!args[key]) throw new Error('Missing --' + key);
  }
  await exec('gh', ['auth', 'status'], process.cwd());
  await verifyVision(config, path.resolve(args['vision-image']));
  const shot = JSON.parse(await fs.readFile(path.resolve(args['shot-plan']), 'utf8'));
  shot.shot_id ||= 'shot-01';
  shot.shot_index ||= 1;
  shot.duration_seconds ||= 3;
  const initialSource = await fs.readFile(path.resolve(args.scene), 'utf8');
  const outputDir = path.resolve(args.output);
  await fs.mkdir(outputDir, { recursive: true });
  const runId = 'q3-' + Date.now().toString(36);
  const branch = 'scene-runs/' + runId;
  const cloneDir = await fs.mkdtemp(path.join(os.tmpdir(), 'autopolis-scene-run-'));
  const sourceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'autopolis-scene-input-'));
  try {
    await exec('gh', ['repo', 'clone', args.repo, cloneDir, '--', '--branch', args['workflow-ref']], process.cwd(), 180000);
    await exec('git', ['checkout', '-b', branch], cloneDir);
    const artist = await runSceneAgent({ action: 'scene_artist', task: { brief: 'One cinematic 3D city shot; improve visual quality while preserving scene contract.' }, shot, current_scene_py: initialSource }, { config });
    if (!artist.available || !artist.source) throw new Error('Scene Artist did not return scene.py');
    let sceneSource = validateSceneSource(artist.source);
    await fs.writeFile(path.join(cloneDir, 'scene.py'), sceneSource, 'utf8');
    await fs.copyFile(path.resolve(args['shot-plan']), path.join(cloneDir, 'shot-plan.json'));
    await fs.writeFile(path.join(cloneDir, 'shot-plan.json'), JSON.stringify(shot, null, 2) + '\n');
    await fs.writeFile(path.join(cloneDir, 'bundle.json'), JSON.stringify({
      schema_version: 1, executor: 'llm_agent', shot_id: shot.shot_id,
      generated_by: 'freellmapi-local', llm_calls_in_ci: 0
    }, null, 2) + '\n');
    await commitPush(cloneDir, branch, 'scene-run: submit initial llm_agent bundle');
    const runIds = [];
    let approved = false;
    for (let iteration = 1; iteration <= 3; iteration += 1) {
      const started = Date.now();
      const artifactDir = path.join(outputDir, 'loop-' + iteration, 'artifact');
      const run = await dispatchAndDownload(args.repo, args['workflow-ref'], branch, 'stills', artifactDir, cloneDir, started);
      runIds.push(run.databaseId);
      const stillDir = path.join(artifactDir, 'artifacts', 'scene-bundle', shot.shot_id);
      const postStill = path.join(stillDir, 'post.png');
      for (const name of ['base_colour.png', 'shading.png', 'lights.png', 'fog.png', 'post.png']) {
        await fs.access(path.join(stillDir, name));
        await fs.copyFile(path.join(stillDir, name), path.join(outputDir, 'loop-' + iteration, name));
      }
      const reviewResult = await runSceneAgent({
        action: 'reviewer', still_path: postStill, shot, iteration,
        prior_feedback: iteration > 1 ? JSON.parse(await fs.readFile(path.join(cloneDir, 'review.json'), 'utf8')) : null
      }, { config });
      if (!reviewResult.available || typeof reviewResult.review?.approved !== 'boolean') throw new Error('Vision Reviewer returned an invalid review.');
      const review = { ...reviewResult.review, shot_id: shot.shot_id, iteration,
        review_status: reviewResult.review.approved ? 'llm_approved' : 'rejected',
        runtime: reviewResult.runtime, still_file: 'post.png' };
      await fs.mkdir(path.join(cloneDir, 'review-loops', 'loop-' + iteration), { recursive: true });
      await fs.copyFile(postStill, path.join(cloneDir, 'review-loops', 'loop-' + iteration, 'still.png'));
      await fs.writeFile(path.join(cloneDir, 'review-loops', 'loop-' + iteration, 'review.json'), JSON.stringify(review, null, 2) + '\n');
      await fs.writeFile(path.join(cloneDir, 'review.json'), JSON.stringify(review, null, 2) + '\n');
      await fs.writeFile(path.join(outputDir, 'loop-' + iteration, 'review.json'), JSON.stringify(review, null, 2) + '\n');
      if (review.approved) { approved = true; await commitPush(cloneDir, branch, 'scene-run: save vision approval receipt'); break; }
      if (iteration < 3) {
        const revised = await runSceneAgent({
          action: 'scene_artist', task: { brief: 'Improve this Blender shot using the reviewer feedback.' },
          shot, current_scene_py: sceneSource, reviewer_feedback: { issues: review.issues, fixes: review.fixes }
        }, { config });
        if (!revised.available || !revised.source) throw new Error('Scene Artist correction failed.');
        sceneSource = validateSceneSource(revised.source);
        await fs.writeFile(path.join(cloneDir, 'scene.py'), sceneSource, 'utf8');
        await commitPush(cloneDir, branch, 'scene-run: apply vision review correction ' + iteration);
      } else {
        await commitPush(cloneDir, branch, 'scene-run: save final rejected vision review');
      }
    }
    const finalStarted = Date.now();
    const finalArtifactDir = path.join(outputDir, 'final-artifact');
    const finalRun = await dispatchAndDownload(args.repo, args['workflow-ref'], branch, 'stills', finalArtifactDir, cloneDir, finalStarted);
    runIds.push(finalRun.databaseId);
    const summary = { status: approved ? 'vision_approved' : 'rejected_after_3_review_loops',
      executor: 'llm_agent', branch, run_ids: runIds, approved, review_loops: Math.min(runIds.length - 1, 3),
      final_artifact: finalArtifactDir, api_key_persisted: false };
    await fs.writeFile(path.join(outputDir, 'worker-receipt.json'), JSON.stringify(summary, null, 2) + '\n');
    if (approved) await exec('git', ['push', 'origin', '--delete', branch], cloneDir, 180000);
    console.log(JSON.stringify(summary, null, 2));
    if (!approved) process.exitCode = 2;
  } finally {
    await fs.rm(cloneDir, { recursive: true, force: true });
    await fs.rm(sourceRoot, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error.stack || String(error)); process.exitCode = 1; });
