#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { getLlmConfig, callChatCompletion, responseText } from '../api/llm-runtime.js';
import { runSceneAgent } from '../scripts/video_scene_agents.mjs';
import { selectVisionReviewer } from './vision-reviewer-selector.mjs';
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
async function loadVisionRegistry(config) {
  const base = new URL(config.endpoint);
  base.pathname = '/v1/models';
  base.search = '';
  const response = await fetch(base, { headers: { Authorization: 'Bearer ' + config.apiKey } });
  if (!response.ok) throw new Error('FreeLLMAPI GET /v1/models failed: HTTP ' + response.status);
  const payload = await response.json();
  const models = Array.isArray(payload.data) ? payload.data : (Array.isArray(payload.models) ? payload.models : []);
  console.log('MODEL_REGISTRY candidates=' + models.length);
  return models;
}
async function waitForPushRun(bundleBranch, expectedSha, outputDir, cloneDir) {
  // A push to scene-runs/<id> is the dispatch event. workflow_dispatch itself
  // requires the workflow to exist on the repository default branch.
  let run = null;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const raw = await exec('gh', ['run', 'list', '--workflow', 'video-production-e2e.yml', '--branch', bundleBranch,
      '--limit', '20', '--json', 'databaseId,headSha,event,status'], cloneDir);
    const runs = JSON.parse(raw || '[]');
    run = runs.find(item => item.event === 'push' && item.headSha === expectedSha);
    if (run) break;
    await delay(5000);
  }
  if (!run) throw new Error('Timed out waiting for the scene-runs push workflow run.');
  await exec('gh', ['run', 'watch', String(run.databaseId)], cloneDir, 1800000);
  await fs.mkdir(outputDir, { recursive: true });
  let downloadFailure = null;
  try {
    await exec('gh', ['run', 'download', String(run.databaseId), '--name', 'autopolis-scene-bundle-proof', '--dir', outputDir], cloneDir, 180000);
  } catch (error) {
    downloadFailure = error;
  }
  const conclusion = await exec('gh', ['run', 'view', String(run.databaseId), '--json', 'conclusion', '--jq', '.conclusion'], cloneDir);
  if (downloadFailure) throw new Error('Run ' + run.databaseId + ' concluded ' + conclusion + '; artifact download failed: ' + downloadFailure.message);
  if (conclusion !== 'success') throw new Error('Run ' + run.databaseId + ' concluded ' + conclusion + '; failure evidence downloaded to ' + outputDir);
  return run;
}
async function commitPush(cloneDir, branch, message) {
  await exec('git', ['add', '-A'], cloneDir);
  const status = await exec('git', ['status', '--porcelain'], cloneDir);
  if (status) {
    await exec('git', ['commit', '-m', message], cloneDir);
    await exec('git', ['push', '-u', 'origin', branch], cloneDir, 180000);
  }
  return exec('git', ['rev-parse', 'HEAD'], cloneDir);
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
  const visionModels = await loadVisionRegistry(config);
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
  try {
    await exec('gh', ['repo', 'clone', args.repo, cloneDir, '--', '--branch', args['workflow-ref']], process.cwd(), 180000);
    const gitLogin = await exec('gh', ['api', 'user', '--jq', '.login'], cloneDir);
    const gitUserId = await exec('gh', ['api', 'user', '--jq', '.id'], cloneDir);
    await exec('git', ['config', 'user.name', gitLogin], cloneDir);
    await exec('git', ['config', 'user.email', gitUserId + '+' + gitLogin + '@users.noreply.github.com'], cloneDir);
    await exec('git', ['checkout', '-b', branch], cloneDir);
    const artist = await runSceneAgent({ action: 'scene_artist', task: { brief: 'One cinematic 3D city shot; improve visual quality while preserving scene contract.' }, shot, current_scene_py: initialSource }, { config });
    if (!artist.available || !artist.source) throw new Error('Scene Artist did not return scene.py');
    let sceneSource = validateSceneSource(artist.source);
    await fs.writeFile(path.join(cloneDir, 'scene.py'), sceneSource, 'utf8');
    await fs.writeFile(path.join(cloneDir, 'shot-plan.json'), JSON.stringify(shot, null, 2) + '\n');
    await fs.writeFile(path.join(cloneDir, 'bundle.json'), JSON.stringify({
      schema_version: 1, executor: 'llm_agent', shot_id: shot.shot_id,
      generated_by: 'freellmapi-local', llm_calls_in_ci: 0
    }, null, 2) + '\n');
    let nextSha = await commitPush(cloneDir, branch, 'scene-run: submit initial llm_agent bundle');
    const runIds = [];
    let approved = false;\n    let reviewerConfig = null;\n    let reviewerSelection = null;
    let reviewLoops = 0;
    let corrections = 0;
    let finalRun = null;
    const finalArtifactDir = path.join(outputDir, 'final-artifact');
    for (let iteration = 1; iteration <= 3; iteration += 1) {
      reviewLoops = iteration;
      const artifactDir = path.join(outputDir, 'loop-' + iteration, 'artifact');
      const run = await waitForPushRun(branch, nextSha, artifactDir, cloneDir);
      runIds.push(run.databaseId);
      const stillDir = path.join(artifactDir, 'artifacts', 'scene-bundle', shot.shot_id);
      const postStill = path.join(stillDir, 'post.png');
      for (const name of ['base_colour.png', 'shading.png', 'lights.png', 'fog.png', 'post.png']) {
        await fs.access(path.join(stillDir, name));
        await fs.copyFile(path.join(stillDir, name), path.join(outputDir, 'loop-' + iteration, name));
      }
      if (!reviewerConfig) {
        const imageBytes = await fs.readFile(postStill);
        const selected = await selectVisionReviewer({
          config, models: visionModels,
          imageDataUrl: 'data:image/png;base64,' + imageBytes.toString('base64')
        });
        reviewerConfig = { ...config, model: selected.model };
        reviewerSelection = { ...selected, image_sanity: selected.sanity, selected_at: new Date().toISOString() };
        await fs.writeFile(path.join(outputDir, 'reviewer-selection.json'), JSON.stringify(reviewerSelection, null, 2) + '\\n');
        console.log('REVIEWER_PINNED model=' + selected.model + ' sanity=' + JSON.stringify(selected.sanity));
      }
      let reviewResult;
      try {
        reviewResult = await runSceneAgent({
          action: 'reviewer', still_path: postStill, shot, iteration,
          prior_feedback: iteration > 1 ? JSON.parse(await fs.readFile(path.join(cloneDir, 'review.json'), 'utf8')) : null
        }, { config: reviewerConfig });
      } catch (error) {
        const failedReview = { review_status: 'review_failed', pass: false, reviewer_model: reviewerConfig.model,
          shot_id: shot.shot_id, iteration, error: String(error.message || error), attempts: 2 };
        await fs.writeFile(path.join(outputDir, 'loop-' + iteration, 'review.json'), JSON.stringify(failedReview, null, 2) + '\\n');
        await fs.mkdir(path.join(cloneDir, 'review-loops', 'loop-' + iteration), { recursive: true });
        await fs.copyFile(postStill, path.join(cloneDir, 'review-loops', 'loop-' + iteration, 'still.png'));
        await fs.writeFile(path.join(cloneDir, 'review-loops', 'loop-' + iteration, 'review.json'), JSON.stringify(failedReview, null, 2) + '\\n');
        await fs.writeFile(path.join(cloneDir, 'review.json'), JSON.stringify(failedReview, null, 2) + '\\n');
        await commitPush(cloneDir, branch, 'scene-run: record review_failed receipt');
        throw new Error('review_failed: ' + failedReview.error);
      }
      if (!reviewResult.available || typeof reviewResult.review?.pass !== 'boolean') throw new Error('Vision Reviewer returned an invalid review.');
      const review = { ...reviewResult.review, shot_id: shot.shot_id, iteration,
        reviewer_model: reviewerConfig.model, review_status: reviewResult.review.pass ? 'llm_approved' : 'rejected',
        runtime: reviewResult.runtime, still_file: 'post.png' };
      await fs.mkdir(path.join(cloneDir, 'review-loops', 'loop-' + iteration), { recursive: true });
      await fs.copyFile(postStill, path.join(cloneDir, 'review-loops', 'loop-' + iteration, 'still.png'));
      await fs.writeFile(path.join(cloneDir, 'review-loops', 'loop-' + iteration, 'review.json'), JSON.stringify(review, null, 2) + '\\n');
      await fs.writeFile(path.join(cloneDir, 'review.json'), JSON.stringify(review, null, 2) + '\\n');
      await fs.writeFile(path.join(outputDir, 'loop-' + iteration, 'review.json'), JSON.stringify(review, null, 2) + '\\n');
      const mustImprove = !review.approved || corrections === 0;
      if (!mustImprove) {
        approved = true;
        nextSha = await commitPush(cloneDir, branch, 'scene-run: save vision approval receipt');
        finalRun = await waitForPushRun(branch, nextSha, finalArtifactDir, cloneDir);
        runIds.push(finalRun.databaseId);
        break;
      }
      if (iteration < 3) {
        const feedback = review.approved
          ? { issues: [], fixes: ['Make one conservative visual polish while preserving the already-approved composition, camera and lighting.'] }
          : { issues: review.issues, fixes: review.fixes };
        const revised = await runSceneAgent({
          action: 'scene_artist', task: { brief: 'Improve this Blender shot using the reviewer feedback. Preserve existing correct elements.' },
          shot, current_scene_py: sceneSource, reviewer_feedback: feedback
        }, { config });
        if (!revised.available || !revised.source) throw new Error('Scene Artist correction failed.');
        sceneSource = validateSceneSource(revised.source);
        await fs.writeFile(path.join(cloneDir, 'scene.py'), sceneSource, 'utf8');
        corrections += 1;
        nextSha = await commitPush(cloneDir, branch, 'scene-run: apply vision review correction ' + iteration);
      } else {
        nextSha = await commitPush(cloneDir, branch, 'scene-run: save final rejected vision review');
        finalRun = await waitForPushRun(branch, nextSha, finalArtifactDir, cloneDir);
        runIds.push(finalRun.databaseId);
      }
    }
    const summary = { status: approved ? 'vision_approved' : 'rejected_after_3_review_loops',
      executor: 'llm_agent', branch, run_ids: runIds, approved, review_loops: reviewLoops, corrections,
      final_artifact: finalArtifactDir, api_key_persisted: false, reviewer_model: reviewerConfig?.model || null };
    await fs.writeFile(path.join(outputDir, 'worker-receipt.json'), JSON.stringify(summary, null, 2) + '\n');
    if (approved) await exec('git', ['push', 'origin', '--delete', branch], cloneDir, 180000);
    console.log(JSON.stringify(summary, null, 2));
    if (!approved) process.exitCode = 2;
  } finally {
    await fs.rm(cloneDir, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error.stack || String(error)); process.exitCode = 1; });
