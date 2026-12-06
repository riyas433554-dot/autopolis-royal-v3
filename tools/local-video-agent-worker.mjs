#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getLlmConfig } from '../api/llm-runtime.js';
import { runSceneAgent } from '../scripts/video_scene_agents.mjs';

export function assertLocalRuntime(config) {
  if (!config?.apiKey) throw new Error('FreeLLMAPI unified API key is required (FREELLMAPI_API_KEY).');
  if (config.model !== 'auto') throw new Error('Set AUTOPOLIS_LLM_MODEL=auto so image requests are routed to vision-capable models.');
  let endpoint;
  try { endpoint = new URL(config.endpoint); } catch { throw new Error('Invalid AUTOPOLIS_LLM_BASE_URL.'); }
  const localHosts = new Set(['localhost', '127.0.0.1', '::1']);
  if (endpoint.protocol !== 'http:' || !localHosts.has(endpoint.hostname) || endpoint.port !== '3001' || endpoint.pathname !== '/v1/chat/completions') {
    throw new Error('Local worker requires FreeLLMAPI at http://localhost:3001/v1/chat/completions; GitHub/Render cannot reach phone localhost.');
  }
  return config;
}

export function validateJobs(jobs) {
  if (!Array.isArray(jobs) || jobs.length === 0) throw new Error('Input must contain a non-empty jobs array.');
  const groups = new Map();
  for (const job of jobs) {
    const shotId = String(job?.shot_id || '');
    const input = job?.input;
    if (!/^shot-\d{2}$/.test(shotId) || !input || !['scene_artist', 'reviewer'].includes(input.action)) {
      throw new Error('Each job needs shot_id=shot-NN and input.action scene_artist|reviewer.');
    }
    const group = groups.get(shotId) || { shot_id: shotId, scene_artist: null, reviewers: [] };
    if (input.action === 'scene_artist') {
      if (group.scene_artist) throw new Error('Duplicate Scene Artist job for ' + shotId + '.');
      if (typeof input.current_scene_py !== 'string' || !input.current_scene_py.trim()) throw new Error('current_scene_py missing for ' + shotId + '.');
      group.scene_artist = job;
    } else {
      if (typeof input.still_path !== 'string' || !input.still_path.trim()) throw new Error('Reviewer still_path missing for ' + shotId + '.');
      group.reviewers.push(job);
    }
    groups.set(shotId, group);
  }
  const result = [...groups.values()].sort((a, b) => a.shot_id.localeCompare(b.shot_id));
  for (const group of result) {
    if (!group.scene_artist) throw new Error('Scene Artist job missing for ' + group.shot_id + '.');
    if (!group.reviewers.length) throw new Error('Reviewer job missing for ' + group.shot_id + '.');
  }
  return result;
}

export function validateSceneSource(source) {
  if (typeof source !== 'string' || !source.trim()) throw new Error('Scene Artist returned empty source.');
  const required = ['AUTOPOLIS_ASSET_MANIFEST', 'bpy.ops.import_scene.gltf', 'mist.hide_render'];
  if (required.some(token => !source.includes(token)) || !/(step=args\[|step=sys\.argv)/.test(source)) {
    throw new Error('Scene Artist source must preserve Poly Haven imports and progressive render-step contract.');
  }
  if (/\b(import\s+(urllib|requests|subprocess|importlib)|from\s+(urllib|requests|subprocess|importlib)\b|eval\s*\(|exec\s*\(|os\.system\s*\()/m.test(source)) {
    throw new Error('Scene Artist source contains a forbidden network or dynamic-execution primitive.');
  }
  return source;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseArgs(args) {
  const inputIndex = args.indexOf('--input');
  const outputIndex = args.indexOf('--output');
  if (inputIndex < 0 || outputIndex < 0 || !args[inputIndex + 1] || !args[outputIndex + 1]) {
    throw new Error('Usage: node tools/local-video-agent-worker.mjs --input jobs.json --output scene-bundle/');
  }
  return { inputPath: path.resolve(args[inputIndex + 1]), outputDir: path.resolve(args[outputIndex + 1]) };
}

export async function processLocalJobs(jobs, outputDir, config, runAgent = runSceneAgent) {
  const groups = validateJobs(jobs);
  await fs.mkdir(outputDir, { recursive: true });
  const calls = [];
  let approvedReviewers = 0;
  for (const group of groups) {
    const shotDir = path.join(outputDir, group.shot_id);
    await fs.mkdir(shotDir, { recursive: true });
    const artistResult = await runAgent(group.scene_artist.input, { config });
    if (!artistResult?.available || !artistResult.source) throw new Error('Scene Artist call failed for ' + group.shot_id + '.');
    const sceneSource = validateSceneSource(artistResult.source);
    const scenePath = path.join(shotDir, 'scene.py');
    await fs.writeFile(scenePath, sceneSource, 'utf8');
    calls.push({
      action: 'scene_artist', shot_id: group.shot_id, executed_at: new Date().toISOString(),
      runtime: artistResult.runtime || { provider: config.provider, model: config.model, endpoint: config.endpoint },
      output_sha256: sha256(Buffer.from(sceneSource)),
    });
    for (let i = 0; i < group.reviewers.length; i++) {
      const reviewerInput = group.reviewers[i].input;
      const imageBytes = await fs.readFile(reviewerInput.still_path);
      if (!imageBytes.length || imageBytes.length > 5 * 1024 * 1024) throw new Error('Reviewer still for ' + group.shot_id + ' must be 1 byte–5 MiB.');
      const reviewResult = await runAgent(reviewerInput, { config });
      if (!reviewResult?.available || typeof reviewResult.review?.approved !== 'boolean') throw new Error('Reviewer call failed for ' + group.shot_id + '.');
      const review = {
        ...reviewResult.review,
        shot_id: group.shot_id,
        review_status: reviewResult.review.approved ? 'llm_approved' : 'rejected',
        still_sha256: sha256(imageBytes),
        runtime: reviewResult.runtime || { provider: config.provider, model: config.model, endpoint: config.endpoint, image_input: true },
      };
      const reviewPath = path.join(shotDir, 'review-' + (i + 1) + '.json');
      await fs.writeFile(reviewPath, JSON.stringify(review, null, 2) + '\n', 'utf8');
      if (review.approved) approvedReviewers += 1;
      calls.push({
        action: 'reviewer', shot_id: group.shot_id, executed_at: new Date().toISOString(),
        still_sha256: review.still_sha256, approved: review.approved, score: review.score,
        runtime: review.runtime,
      });
    }
  }
  const manifest = {
    schema_version: 1, provider: 'freellmapi-local', endpoint: config.endpoint,
    model: config.model, wire_format: 'openai-chat-completions', executor: 'llm_agent',
    calls, shot_ids: groups.map(group => group.shot_id),
    scene_artist_calls: calls.filter(call => call.action === 'scene_artist').length,
    reviewer_calls: calls.filter(call => call.action === 'reviewer').length,
    approved_reviewers: approvedReviewers,
    status: approvedReviewers === calls.filter(call => call.action === 'reviewer').length ? 'ready_for_local_bundle_consumption' : 'rejected',
    api_key_persisted: false, generated_at: new Date().toISOString(),
  };
  await fs.writeFile(path.join(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}

async function main() {
  if (!process.env.AUTOPOLIS_LLM_API_KEY && process.env.FREELLMAPI_API_KEY) process.env.AUTOPOLIS_LLM_API_KEY = process.env.FREELLMAPI_API_KEY;
  process.env.AUTOPOLIS_LLM_BASE_URL ||= 'http://localhost:3001/v1/chat/completions';
  process.env.AUTOPOLIS_LLM_MODEL ||= 'auto';
  const inputIndex = process.argv.indexOf('--input');
  const outputIndex = process.argv.indexOf('--output');
  if (inputIndex < 0 || outputIndex < 0 || !process.argv[inputIndex + 1] || !process.argv[outputIndex + 1]) {
    throw new Error('Usage: node tools/local-video-agent-worker.mjs --input jobs.json --output scene-bundle/');
  }
  const inputPath = path.resolve(process.argv[inputIndex + 1]);
  const outputDir = path.resolve(process.argv[outputIndex + 1]);
  const config = assertLocalRuntime(getLlmConfig());
  const input = JSON.parse(await fs.readFile(inputPath, 'utf8'));
  const manifest = await processLocalJobs(input.jobs, outputDir, config);
  console.log(JSON.stringify({ status: manifest.status, provider: manifest.provider, model: manifest.model, scene_artist_calls: manifest.scene_artist_calls, reviewer_calls: manifest.reviewer_calls, approved_reviewers: manifest.approved_reviewers, bundle_dir: outputDir }, null, 2));
  if (manifest.status !== 'ready_for_local_bundle_consumption') process.exitCode = 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(error => { console.error(error.stack || String(error)); process.exitCode = 1; });
}
