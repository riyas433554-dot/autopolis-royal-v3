import fs from 'node:fs/promises';
import { getLlmConfig, callChatCompletion, responseText } from '../api/llm-runtime.js';
import { parseReviewerJson } from '../tools/vision-reviewer-selector.mjs';

const REVIEW_SYSTEM = `You are a strict visual QA reviewer. Inspect the supplied rendered image pixels and compare it with the shot brief. Return ONLY valid JSON, no markdown, no prose, no chain-of-thought. Schema: {"scores":{"composition":0,"lighting":0,"fog":0,"architecture":0,"visual_clarity":0},"fixes":["specific fix 1","specific fix 2","specific fix 3"],"pass":false,"summary":"short evidence-based summary"}. Every score is an integer 0-10. Always provide exactly three concrete, actionable fixes even when pass=true (then suggest polish only). Set pass=true only when the image visibly meets the brief and no critical defect remains. Do not infer invisible details.`;

export async function runSceneAgent(input, deps = {}) {
  const config = deps.config || getLlmConfig();
  const complete = deps.callCompletion || callChatCompletion;
  if (!config.apiKey || !config.model) return { available: false, reason: 'LLM runtime is not configured' };
  if (input.action === 'scene_artist') {
    const messages = [
      { role: 'system', content: 'Return only a complete runnable Blender scene.py. Preserve shot layout, CLI arguments and progressive step controls. You MUST load the CC0 asset manifest from AUTOPOLIS_ASSET_MANIFEST, import its glTF architecture, street-lamp and covered-car meshes with bpy.ops.import_scene.gltf, append both texture .blend materials, load its HDRI, and report model counts in AUTOPOLIS_SCENE_QC. Do not recreate buildings, cars or lamps with primitive cubes. No subprocess, network imports, eval, exec or dynamic imports.' },
      { role: 'user', content: JSON.stringify(input) }
    ];
    const payload = await complete(config, messages, 8000, { temperature: 0.2 });
    const source = responseText(payload);
    if (!source) throw new Error('Empty Scene Artist response');
    return { available: true, source, runtime: { provider: config.provider, model: payload?.model || config.model, endpoint: config.endpoint, wire_format: 'openai-chat-completions' } };
  }
  if (input.action !== 'reviewer') throw new Error('Unsupported scene agent action');

  const image = await fs.readFile(input.still_path);
  const imageUrl = 'data:image/png;base64,' + image.toString('base64');
  const baseMessages = [
    { role: 'system', content: REVIEW_SYSTEM },
    { role: 'user', content: [
      { type: 'text', text: JSON.stringify({ shot: input.shot, iteration: input.iteration, prior_feedback: input.prior_feedback || null, instruction: 'Review only the visible still. Score each rubric category and give exactly three concrete fixes.' }) },
      { type: 'image_url', image_url: { url: imageUrl } }
    ] }
  ];
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const messages = attempt === 1 ? baseMessages : [
      ...baseMessages,
      { role: 'assistant', content: 'The previous response was not valid JSON matching the required schema.' },
      { role: 'user', content: 'Retry once. Output only the exact JSON object. No markdown, no reasoning, no extra text.' }
    ];
    try {
      const payload = await complete(config, messages, 1800, { temperature: 0.1, responseFormat: { type: 'json_object' } });
      const review = parseReviewerJson(responseText(payload));
      return { available: true, review, runtime: { provider: config.provider, model: payload?.model || config.model, endpoint: config.endpoint, wire_format: 'openai-chat-completions', image_input: true, attempts: attempt } };
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error('review_failed: reviewer JSON invalid after one retry: ' + String(lastError?.message || lastError));
}
