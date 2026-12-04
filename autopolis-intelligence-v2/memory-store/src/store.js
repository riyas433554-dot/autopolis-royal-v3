import { randomUUID } from 'node:crypto';
import {
  requireString, requireConfidence, requirePlainObject, requireIdempotencyKey,
  MEMORY_STATUS, OPERATION,
} from './types.js';
import { NotFoundError, ConflictError, AuthorizationError, IdempotencyError, ValidationError } from './errors.js';

const now = () => new Date().toISOString();
const clone = value => structuredClone(value);

function stableValue(value) {
  if (value instanceof Date) return { __date: value.toISOString() };
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  }
  return value;
}
function fingerprint(value) {
  return JSON.stringify(stableValue(value));
}
function idempotencyKey(tenantId, userId, key) {
  return key ? tenantId + '|' + userId + '|' + key : null;
}
function cachedResult(adapter, key, requestFingerprint) {
  if (!key || !adapter.idempotency.has(key)) return null;
  const entry = adapter.idempotency.get(key);
  if (entry.fingerprint !== requestFingerprint) {
    throw new IdempotencyError('Idempotency key was already used with a different request');
  }
  return clone(entry.result);
}
function storeIdempotentResult(adapter, key, requestFingerprint, result) {
  if (key) adapter.idempotency.set(key, { fingerprint: requestFingerprint, result: clone(result), timestamp: now() });
}
function validateOptions(options) {
  return requirePlainObject(options, 'options');
}
function validateScope(tenantId, userId) {
  requireString(tenantId, 'tenantId');
  requireString(userId, 'userId');
}
function ownedRecord(adapter, tenantId, userId, memoryId) {
  requireString(memoryId, 'memoryId');
  const record = adapter.memories.get(memoryId);
  if (!record) throw new NotFoundError('Memory "' + memoryId + '" not found');
  if (record.tenantId !== tenantId || record.userId !== userId) {
    throw new AuthorizationError('Memory does not belong to the specified tenant/user');
  }
  return record;
}

class InMemoryAdapter {
  constructor() {
    this.memories = new Map();
    this.idempotency = new Map();
    this.byTenantUser = new Map();
  }
  _scopeKey(tenantId, userId) { return tenantId + '|' + userId; }
  _addIndex(tenantId, userId, memoryId) {
    const key = this._scopeKey(tenantId, userId);
    if (!this.byTenantUser.has(key)) this.byTenantUser.set(key, new Set());
    this.byTenantUser.get(key).add(memoryId);
  }
}

export class MemoryStore {
  constructor(adapter = new InMemoryAdapter()) {
    if (!adapter || !(adapter.memories instanceof Map) || !(adapter.idempotency instanceof Map)) {
      throw new TypeError('adapter must implement the memory-store adapter contract');
    }
    this.adapter = adapter;
  }

  remember(tenantId, userId, content, options = {}) {
    validateScope(tenantId, userId);
    requireString(content, 'content');
    validateOptions(options);
    const confidence = options.confidence === undefined ? 1 : requireConfidence(options.confidence);
    const tags = options.tags === undefined ? {} : clone(requirePlainObject(options.tags, 'tags'));
    const metadata = options.metadata === undefined ? {} : clone(requirePlainObject(options.metadata, 'metadata'));
    const key = idempotencyKey(tenantId, userId, options.idempotencyKey === undefined ? null : requireIdempotencyKey(options.idempotencyKey));
    const requestFingerprint = fingerprint({ operation: OPERATION.REMEMBER, content, confidence, tags, metadata });
    const cached = cachedResult(this.adapter, key, requestFingerprint);
    if (cached) return cached;

    const id = randomUUID();
    const timestamp = now();
    const record = {
      id, tenantId, userId, content, status: MEMORY_STATUS.ACTIVE, confidence, tags, metadata,
      createdAt: timestamp, updatedAt: timestamp, version: 1,
      supersededBy: null, supersedes: null, contradictedBy: null, contradicts: null,
      forgottenAt: null,
      provenance: [{ operation: OPERATION.REMEMBER, memoryId: id, timestamp, confidence, actor: { tenantId, userId } }],
    };
    this.adapter.memories.set(id, record);
    this.adapter._addIndex?.(tenantId, userId, id);
    const result = { id, record: clone(record) };
    storeIdempotentResult(this.adapter, key, requestFingerprint, result);
    return result;
  }

  retrieve(tenantId, userId, memoryId) {
    validateScope(tenantId, userId);
    const record = ownedRecord(this.adapter, tenantId, userId, memoryId);
    if (record.status === MEMORY_STATUS.FORGOTTEN) throw new NotFoundError('Memory "' + memoryId + '" not found');
    return clone(record);
  }

  update(tenantId, userId, memoryId, updates, options = {}) {
    validateScope(tenantId, userId);
    requirePlainObject(updates, 'updates');
    validateOptions(options);
    const allowed = new Set(['content', 'confidence', 'tags', 'metadata']);
    if (!Object.keys(updates).length || Object.keys(updates).some(key => !allowed.has(key))) {
      throw new ValidationError('updates must contain at least one supported field');
    }
    const suppliedKey = options.idempotencyKey === undefined ? null : requireIdempotencyKey(options.idempotencyKey);
    const key = suppliedKey ? idempotencyKey(tenantId, userId, memoryId + '|update|' + suppliedKey) : null;
    const requestFingerprint = fingerprint({ operation: OPERATION.UPDATE, memoryId, updates });
    const cached = cachedResult(this.adapter, key, requestFingerprint);
    if (cached) return cached;

    const record = ownedRecord(this.adapter, tenantId, userId, memoryId);
    if (record.status !== MEMORY_STATUS.ACTIVE) throw new ConflictError('Only active memories can be updated');
    const next = clone(record);
    if (updates.content !== undefined) next.content = requireString(updates.content, 'content');
    if (updates.confidence !== undefined) next.confidence = requireConfidence(updates.confidence);
    if (updates.tags !== undefined) next.tags = clone(requirePlainObject(updates.tags, 'tags'));
    if (updates.metadata !== undefined) next.metadata = clone(requirePlainObject(updates.metadata, 'metadata'));
    next.updatedAt = now();
    next.version = record.version + 1;
    next.provenance.push({ operation: OPERATION.UPDATE, memoryId, timestamp: next.updatedAt, confidence: next.confidence, actor: { tenantId, userId } });
    this.adapter.memories.set(memoryId, next);
    const result = { id: memoryId, record: clone(next) };
    storeIdempotentResult(this.adapter, key, requestFingerprint, result);
    return result;
  }

  supersede(tenantId, userId, memoryId, newContent, options = {}) {
    validateScope(tenantId, userId);
    requireString(memoryId, 'memoryId');
    requireString(newContent, 'newContent');
    validateOptions(options);
    const confidence = options.confidence === undefined ? 1 : requireConfidence(options.confidence);
    const suppliedKey = options.idempotencyKey === undefined ? null : requireIdempotencyKey(options.idempotencyKey);
    const key = suppliedKey ? idempotencyKey(tenantId, userId, memoryId + '|supersede|' + suppliedKey) : null;
    const requestFingerprint = fingerprint({ operation: OPERATION.SUPERSEDE, memoryId, newContent, confidence });
    const cached = cachedResult(this.adapter, key, requestFingerprint);
    if (cached) return cached;

    const record = ownedRecord(this.adapter, tenantId, userId, memoryId);
    if (record.status !== MEMORY_STATUS.ACTIVE) throw new ConflictError('Only active memories can be superseded');
    const timestamp = now();
    const newId = randomUUID();
    const oldRecord = clone(record);
    oldRecord.status = MEMORY_STATUS.SUPERSEDED;
    oldRecord.supersededBy = newId;
    oldRecord.updatedAt = timestamp;
    oldRecord.provenance.push({ operation: OPERATION.SUPERSEDE, memoryId, timestamp, confidence: oldRecord.confidence, actor: { tenantId, userId } });
    const newRecord = {
      id: newId, tenantId, userId, content: newContent, status: MEMORY_STATUS.ACTIVE, confidence,
      tags: clone(record.tags), metadata: clone(record.metadata), createdAt: timestamp, updatedAt: timestamp, version: 1,
      supersededBy: null, supersedes: memoryId, contradictedBy: null, contradicts: null, forgottenAt: null,
      provenance: [
        { operation: OPERATION.REMEMBER, memoryId: newId, timestamp, confidence, actor: { tenantId, userId } },
        { operation: OPERATION.SUPERSEDE, memoryId: newId, timestamp, confidence, actor: { tenantId, userId }, supersedes: memoryId },
      ],
    };
    this.adapter.memories.set(memoryId, oldRecord);
    this.adapter.memories.set(newId, newRecord);
    this.adapter._addIndex?.(tenantId, userId, newId);
    const result = { id: newId, record: clone(newRecord), supersedes: memoryId };
    storeIdempotentResult(this.adapter, key, requestFingerprint, result);
    return result;
  }

  contradict(tenantId, userId, memoryId, newContent, options = {}) {
    validateScope(tenantId, userId);
    requireString(memoryId, 'memoryId');
    requireString(newContent, 'newContent');
    validateOptions(options);
    const confidence = options.confidence === undefined ? 1 : requireConfidence(options.confidence);
    const suppliedKey = options.idempotencyKey === undefined ? null : requireIdempotencyKey(options.idempotencyKey);
    const key = suppliedKey ? idempotencyKey(tenantId, userId, memoryId + '|contradict|' + suppliedKey) : null;
    const requestFingerprint = fingerprint({ operation: OPERATION.CONTRADICT, memoryId, newContent, confidence });
    const cached = cachedResult(this.adapter, key, requestFingerprint);
    if (cached) return cached;

    const record = ownedRecord(this.adapter, tenantId, userId, memoryId);
    if (record.status !== MEMORY_STATUS.ACTIVE) throw new ConflictError('Only active memories can be contradicted');
    const timestamp = now();
    const newId = randomUUID();
    const oldRecord = clone(record);
    oldRecord.status = MEMORY_STATUS.CONTRADICTED;
    oldRecord.contradictedBy = newId;
    oldRecord.updatedAt = timestamp;
    oldRecord.provenance.push({ operation: OPERATION.CONTRADICT, memoryId, timestamp, confidence: oldRecord.confidence, actor: { tenantId, userId } });
    const newRecord = {
      id: newId, tenantId, userId, content: newContent, status: MEMORY_STATUS.ACTIVE, confidence,
      tags: clone(record.tags), metadata: clone(record.metadata), createdAt: timestamp, updatedAt: timestamp, version: 1,
      supersededBy: null, supersedes: null, contradictedBy: null, contradicts: memoryId, forgottenAt: null,
      provenance: [
        { operation: OPERATION.REMEMBER, memoryId: newId, timestamp, confidence, actor: { tenantId, userId } },
        { operation: OPERATION.CONTRADICT, memoryId: newId, timestamp, confidence, actor: { tenantId, userId }, contradicts: memoryId },
      ],
    };
    this.adapter.memories.set(memoryId, oldRecord);
    this.adapter.memories.set(newId, newRecord);
    this.adapter._addIndex?.(tenantId, userId, newId);
    const result = { id: newId, record: clone(newRecord), contradicts: memoryId };
    storeIdempotentResult(this.adapter, key, requestFingerprint, result);
    return result;
  }

  forget(tenantId, userId, memoryId, options = {}) {
    validateScope(tenantId, userId);
    requireString(memoryId, 'memoryId');
    validateOptions(options);
    const suppliedKey = options.idempotencyKey === undefined ? null : requireIdempotencyKey(options.idempotencyKey);
    const key = suppliedKey ? idempotencyKey(tenantId, userId, memoryId + '|forget|' + suppliedKey) : null;
    const requestFingerprint = fingerprint({ operation: OPERATION.FORGET, memoryId });
    const cached = cachedResult(this.adapter, key, requestFingerprint);
    if (cached) return cached;

    const record = ownedRecord(this.adapter, tenantId, userId, memoryId);
    if (record.status === MEMORY_STATUS.FORGOTTEN) throw new ConflictError('Memory is already forgotten');
    const next = clone(record);
    next.status = MEMORY_STATUS.FORGOTTEN;
    next.forgottenAt = now();
    next.updatedAt = next.forgottenAt;
    next.provenance.push({ operation: OPERATION.FORGET, memoryId, timestamp: next.forgottenAt, confidence: next.confidence, actor: { tenantId, userId } });
    this.adapter.memories.set(memoryId, next);
    const result = { id: memoryId, record: clone(next) };
    storeIdempotentResult(this.adapter, key, requestFingerprint, result);
    return result;
  }

  provenance(tenantId, userId, memoryId) {
    validateScope(tenantId, userId);
    const record = ownedRecord(this.adapter, tenantId, userId, memoryId);
    return clone(record.provenance);
  }

  get adapterType() { return 'in-memory'; }
}
