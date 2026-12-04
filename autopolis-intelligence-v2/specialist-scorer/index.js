/**
 * Fail-closed specialist scoring and deterministic routing.
 * Node built-ins only.
 */
const DEFAULT_WEIGHTS = Object.freeze({
  capability: 0.30,
  availability: 0.25,
  successHistory: 0.20,
  recency: 0.15,
  complexity: 0.10,
});
const WEIGHT_KEYS = Object.keys(DEFAULT_WEIGHTS);
const DAY_MS = 86_400_000;
const MAX_RECENCY_DAYS = 30;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseTimestamp(value, fallback) {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function validateWeights(overrides = {}) {
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new TypeError('weights must be an object');
  }
  for (const key of Object.keys(overrides)) {
    if (!WEIGHT_KEYS.includes(key)) throw new RangeError('unknown weight: ' + key);
  }
  const weights = { ...DEFAULT_WEIGHTS, ...overrides };
  const values = Object.values(weights);
  if (values.some(value => !Number.isFinite(value) || value < 0)) {
    throw new RangeError('weights must be finite and non-negative');
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  if (Math.abs(total - 1) > 1e-9) throw new RangeError('weights must sum to 1');
  return weights;
}

function parseIPv4(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map(part => {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    return Number.isInteger(value) && value >= 0 && value <= 255 ? value : null;
  });
  return octets.some(value => value === null)
    ? null
    : (((octets[0] * 256 + octets[1]) * 256 + octets[2]) * 256 + octets[3]);
}

function subnetMatch(specialistSubnet, taskAddress) {
  if (!taskAddress) return true;
  if (typeof specialistSubnet !== 'string' || typeof taskAddress !== 'string') return false;
  const slash = specialistSubnet.indexOf('/');
  const networkText = slash === -1 ? specialistSubnet : specialistSubnet.slice(0, slash);
  const prefixText = slash === -1 ? '32' : specialistSubnet.slice(slash + 1);
  if (!/^\d{1,2}$/.test(prefixText)) return false;
  const prefix = Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const network = parseIPv4(networkText);
  const address = parseIPv4(taskAddress);
  if (network === null || address === null) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return ((network >>> 0) & mask) === ((address >>> 0) & mask);
}

function ineligible(specialistId, reason, breakdown = {}) {
  return { specialistId, eligible: false, score: -Infinity, breakdown, reasons: [reason] };
}

export function computeScore(specialist, task, options = {}) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    return ineligible(specialist?.id, 'invalid_task');
  }
  if (!specialist || typeof specialist !== 'object' || Array.isArray(specialist)) {
    return ineligible(undefined, 'invalid_specialist');
  }

  const weights = validateWeights(options.weights || {});
  const nowMs = parseTimestamp(options.now, Date.now());

  if (specialist.available !== true) {
    return ineligible(specialist.id, 'specialist_not_available', { availability: 0 });
  }
  if (task.managementSubnet && !subnetMatch(specialist.managementSubnet, task.managementSubnet)) {
    return ineligible(specialist.id, 'management_subnet_mismatch', { availability: 1 });
  }

  const gates = Array.isArray(options.gates) ? options.gates : [];
  for (const gate of gates) {
    if (typeof gate !== 'function') {
      return ineligible(specialist.id, 'gate_rejected');
    }
    try {
      if (gate(specialist, task, options) !== true) return ineligible(specialist.id, 'gate_rejected');
    } catch {
      return ineligible(specialist.id, 'gate_threw');
    }
  }

  const required = Array.isArray(task.requiredSkills) ? task.requiredSkills.filter(x => typeof x === 'string') : [];
  const skills = Array.isArray(specialist.skills) ? specialist.skills.filter(x => typeof x === 'string') : [];
  const matched = required.filter(skill => skills.includes(skill));
  const capability = required.length ? matched.length / required.length : 1;

  const history = specialist.successHistory && typeof specialist.successHistory === 'object'
    ? specialist.successHistory : {};
  const total = Math.max(0, finiteNumber(history.total) ?? 0);
  const successes = Math.max(0, finiteNumber(history.successes) ?? 0);
  const successHistory = total > 0 ? clamp(successes / total, 0, 1) : 0.5;

  const lastAssignment = parseTimestamp(specialist.lastAssignment, null);
  const recency = lastAssignment === null
    ? 0.5
    : lastAssignment > nowMs
      ? 1
      : clamp(1 - ((nowMs - lastAssignment) / DAY_MS) / MAX_RECENCY_DAYS, 0, 1);

  const taskComplexity = clamp(finiteNumber(task.complexity) ?? 1, 1, 5);
  const specialistLevel = clamp(finiteNumber(specialist.level) ?? 1, 1, 5);
  const complexity = clamp(1 - Math.abs(specialistLevel - taskComplexity) / 4, 0, 1);

  const breakdown = {
    capability,
    availability: 1,
    successHistory,
    recency,
    complexity,
  };
  const score = WEIGHT_KEYS.reduce((sum, key) => sum + breakdown[key] * weights[key], 0);
  return { specialistId: specialist.id, eligible: true, score, breakdown, reasons: [] };
}

export function selectBestSpecialist(specialists, task, options = {}) {
  const list = Array.isArray(specialists) ? specialists : [];
  const eligible = list.map(s => computeScore(s, task, options)).filter(result => result.eligible);
  eligible.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.specialistId ?? '').localeCompare(String(b.specialistId ?? ''));
  });
  return eligible[0] || null;
}
