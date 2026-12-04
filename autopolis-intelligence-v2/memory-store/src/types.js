import { ValidationError } from './errors.js';

export const MEMORY_STATUS = Object.freeze({
  ACTIVE: 'active',
  SUPERSEDED: 'superseded',
  CONTRADICTED: 'contradicted',
  FORGOTTEN: 'forgotten',
});
export const OPERATION = Object.freeze({
  REMEMBER: 'remember',
  UPDATE: 'update',
  SUPERSEDE: 'supersede',
  CONTRADICT: 'contradict',
  FORGET: 'forget',
});

export function requireString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ValidationError('"' + field + '" must be a non-empty string');
  }
  return value;
}
export function requireConfidence(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ValidationError('"confidence" must be a number between 0 and 1');
  }
  return value;
}
export function requirePlainObject(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError('"' + field + '" must be a plain object');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new ValidationError('"' + field + '" must be a plain object');
  }
  return value;
}
export function requireIdempotencyKey(value) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > 128) {
    throw new ValidationError('"idempotencyKey" must be a non-empty string (max 128 chars)');
  }
  return value.trim();
}
