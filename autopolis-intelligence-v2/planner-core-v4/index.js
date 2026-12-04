'use strict';

import crypto from 'node:crypto';

const DEFAULT_MAX_DEPTH = 0;
const DEFAULT_MAX_STEPS = 64;
const MIN_MAX_DEPTH = 0;
const MAX_MAX_DEPTH = 16;
const MIN_MAX_STEPS = 1;
const MAX_MAX_STEPS = 1024;
const MAX_INPUT_CHARS = 100_000;

function sha256Id(parentId, description, depth) {
  const canonical = JSON.stringify([parentId, description, depth]);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function normalizeOptions(options) {
  if (options === null || options === undefined) {
    return { maxDepth: DEFAULT_MAX_DEPTH, maxSteps: DEFAULT_MAX_STEPS, recursive: false };
  }
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object, null, or undefined');
  }

  const maxDepth = options.maxDepth === undefined ? DEFAULT_MAX_DEPTH : options.maxDepth;
  const maxSteps = options.maxSteps === undefined ? DEFAULT_MAX_STEPS : options.maxSteps;
  if (!Number.isInteger(maxDepth) || maxDepth < MIN_MAX_DEPTH || maxDepth > MAX_MAX_DEPTH) {
    throw new TypeError('maxDepth must be an integer between ' + MIN_MAX_DEPTH + ' and ' + MAX_MAX_DEPTH);
  }
  if (!Number.isInteger(maxSteps) || maxSteps < MIN_MAX_STEPS || maxSteps > MAX_MAX_STEPS) {
    throw new TypeError('maxSteps must be an integer between ' + MIN_MAX_STEPS + ' and ' + MAX_MAX_STEPS);
  }
  if (options.recursive !== undefined && typeof options.recursive !== 'boolean') {
    throw new TypeError('recursive must be a boolean when provided');
  }

  return {
    maxDepth,
    maxSteps,
    recursive: options.recursive === undefined ? maxDepth > 0 : options.recursive,
  };
}

function splitHierarchy(line) {
  const parts = [];
  let current = '';
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '\\') {
      const next = line[index + 1];
      if (next === '>' || next === '\\') {
        current += next;
        index += 1;
      } else {
        current += char;
      }
    } else if (char === '>') {
      parts.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current.trim());
  if (parts.some(part => !part)) {
    throw new TypeError('hierarchy segments must not be empty');
  }
  return parts;
}

function decompose(input, options) {
  if (typeof input !== 'string') {
    throw new TypeError('input must be a string');
  }
  if (input.length > MAX_INPUT_CHARS) {
    throw new RangeError('input exceeds maximum length of ' + MAX_INPUT_CHARS + ' UTF-16 code units');
  }
  const normalized = normalizeOptions(options);
  const lines = input.normalize('NFC').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const steps = [];
  const nodeByPath = new Map();
  let truncated = false;

  function addNode(parentId, description, depth, pathKey) {
    if (nodeByPath.has(pathKey)) return nodeByPath.get(pathKey);
    if (steps.length >= normalized.maxSteps) {
      truncated = true;
      return null;
    }
    const id = sha256Id(parentId, description, depth);
    const node = { id, description, depth, parentId };
    steps.push(node);
    nodeByPath.set(pathKey, node);
    return node;
  }

  for (const line of lines) {
    const parts = normalized.recursive ? splitHierarchy(line) : [line];
    let parentId = null;
    const pathParts = [];
    const maxParts = normalized.recursive ? Math.min(parts.length, normalized.maxDepth + 1) : 1;
    if (normalized.recursive && parts.length > maxParts) truncated = true;

    for (let depth = 0; depth < maxParts; depth += 1) {
      const description = parts[depth];
      pathParts.push(description);
      const pathKey = JSON.stringify(pathParts);
      const node = addNode(parentId, description, depth, pathKey);
      if (!node) break;
      parentId = node.id;
    }
  }

  return {
    steps,
    depth: steps.length ? Math.max(...steps.map(step => step.depth)) : 0,
    maxDepth: normalized.maxDepth,
    maxSteps: normalized.maxSteps,
    recursive: normalized.recursive,
    truncated,
  };
}

export { decompose };
