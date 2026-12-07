import { callChatCompletion, responseText } from '../api/llm-runtime.js';

const FAMILY_PRIORITY = [
  /gemini.*flash/i,
  /qwen.*(vl|vision)/i,
  /llama[-_. ]?3[.]2.*vision/i,
  /gpt[-_. ]?4o/i,
  /command[-_. ]?a.*vision/i,
];
const REASONING = /reason|reasoning|think|thinking|nemotron.*(nano|reason)|(^|[/_-])o[13]([/_-]|$)|deepseek-r1/i;

export function isVisionCandidate(model) {
  const id = String(model?.id || model?.name || '');
  const metadata = JSON.stringify(model || {}).toLowerCase();
  const hinted = model?.vision_hint === true || /vision_hint["']?\s*:\s*true/.test(metadata) ||
    /vision|multimodal|image|visual|qwen.*vl|gpt-4o|gemini|llama.*vision|command-a.*vision/.test(id.toLowerCase() + ' ' + metadata);
  return Boolean(id && hinted && !REASONING.test(id));
}
export function rankVisionCandidates(models) {
  return models.filter(isVisionCandidate).map((model, index) => ({
    id: String(model.id || model.name), index,
    priority: Math.max(0, FAMILY_PRIORITY.findIndex(pattern => pattern.test(String(model.id || model.name))) + 1) || 99,
  })).sort((a,b) => a.priority - b.priority || a.index - b.index).map(item => item.id);
}
function parseJsonOnly(text) {
  const clean = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const parsed = JSON.parse(clean);
  if (typeof parsed.buildings !== 'boolean' || typeof parsed.fog !== 'boolean' ||
      typeof parsed.lights !== 'boolean' || typeof parsed.evidence !== 'string' ||
      parsed.evidence.trim().length < 8) throw new Error('Image sanity JSON did not contain grounded buildings/fog/lights booleans and evidence');
  return parsed;
}
export async function selectVisionReviewer({ config, models, imageDataUrl, complete = callChatCompletion }) {
  const candidates = rankVisionCandidates(models);
  if (!candidates.length) throw new Error('No non-reasoning vision_hint=true reviewer candidates found in /v1/models');
  const failures = [];
  for (const model of candidates) {
    try {
      const payload = await complete({ ...config, model }, [{
        role: 'system',
        content: 'You are a visual QA classifier. Inspect the supplied image pixels. Return ONLY one JSON object, no markdown and no reasoning, with booleans buildings, fog, lights and a concise evidence string. Do not claim an element is present unless visibly supported.'
      }, {
        role: 'user',
        content: [{ type: 'text', text: 'Accuracy sanity check for a rendered futuristic city still: are buildings, visible atmospheric fog, and visible lights actually present? Return {"buildings":true,"fog":true,"lights":true,"evidence":"..."} with accurate booleans.' }, { type: 'image_url', image_url: { url: imageDataUrl } }]
      }], 700, { temperature: 0, responseFormat: { type: 'json_object' } });
      const sanity = parseJsonOnly(responseText(payload));
      if (!sanity.buildings || !sanity.fog || !sanity.lights) throw new Error('City still failed visual sanity: ' + JSON.stringify(sanity));
      return { model, sanity, candidates_tried: candidates.slice(0, candidates.indexOf(model) + 1), provider_model: payload?.model || model };
    } catch (error) {
      failures.push(model + ': ' + String(error.message || error).slice(0, 220));
    }
  }
  throw new Error('No candidate passed real city-image JSON sanity. ' + failures.join(' | '));
}

export function parseReviewerJson(text) {
  const clean = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const value = JSON.parse(clean);
  if (!value || typeof value !== 'object' || typeof value.pass !== 'boolean' ||
      !value.scores || typeof value.scores !== 'object' ||
      !Array.isArray(value.fixes) || value.fixes.length !== 3 ||
      value.fixes.some(item => typeof item !== 'string' || !item.trim())) {
    throw new Error('Reviewer JSON schema invalid: require scores, exactly 3 concrete fixes, and boolean pass');
  }
  for (const key of ['composition','lighting','fog','architecture','visual_clarity']) {
    const score = value.scores[key];
    if (!Number.isFinite(score) || score < 0 || score > 10) throw new Error('Reviewer score missing/invalid: ' + key);
  }
  return value;
}
