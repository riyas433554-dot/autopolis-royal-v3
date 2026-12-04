import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MemoryStore, MEMORY_STATUS, AuthorizationError, ConflictError,
  IdempotencyError, NotFoundError, ValidationError,
} from '../autopolis-intelligence-v2/memory-store/src/index.js';

function createStore() { return new MemoryStore(); }

test('remember stores confidence, metadata and provenance', () => {
  const store = createStore();
  const result = store.remember('tenant-a', 'user-a', 'prefers dark mode', {
    confidence: 0.8, tags: { kind: 'preference' }, metadata: { source: 'chat' },
  });
  assert.equal(result.record.status, MEMORY_STATUS.ACTIVE);
  assert.equal(result.record.confidence, 0.8);
  assert.equal(result.record.provenance[0].operation, 'remember');
});

test('tenant and user boundaries are enforced on retrieval', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'private fact');
  assert.throws(() => store.retrieve('tenant-b', 'user-a', id), AuthorizationError);
  assert.throws(() => store.retrieve('tenant-a', 'user-b', id), AuthorizationError);
});

test('update increments version and appends provenance', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'old', { confidence: 0.4 });
  const result = store.update('tenant-a', 'user-a', id, { content: 'new', confidence: 0.9 });
  assert.equal(result.record.content, 'new');
  assert.equal(result.record.version, 2);
  assert.equal(result.record.provenance.at(-1).operation, 'update');
});

test('same idempotency key and same payload returns original result', () => {
  const store = createStore();
  const first = store.remember('tenant-a', 'user-a', 'same', { idempotencyKey: 'key-1' });
  const second = store.remember('tenant-a', 'user-a', 'same', { idempotencyKey: 'key-1' });
  assert.equal(first.id, second.id);
});

test('reusing an idempotency key with a different payload fails', () => {
  const store = createStore();
  store.remember('tenant-a', 'user-a', 'first', { idempotencyKey: 'key-1' });
  assert.throws(() => store.remember('tenant-a', 'user-a', 'different', { idempotencyKey: 'key-1' }), IdempotencyError);
});

test('idempotency keys are scoped to tenant and user', () => {
  const store = createStore();
  const a = store.remember('tenant-a', 'user-a', 'one', { idempotencyKey: 'same' });
  const b = store.remember('tenant-a', 'user-b', 'two', { idempotencyKey: 'same' });
  assert.notEqual(a.id, b.id);
});

test('supersede marks old fact and links the replacement', () => {
  const store = createStore();
  const old = store.remember('tenant-a', 'user-a', 'lives in Delhi');
  const next = store.supersede('tenant-a', 'user-a', old.id, 'lives in Siliguri');
  assert.equal(store.retrieve('tenant-a', 'user-a', old.id).status, MEMORY_STATUS.SUPERSEDED);
  assert.equal(next.record.supersedes, old.id);
  assert.equal(store.retrieve('tenant-a', 'user-a', old.id).supersededBy, next.id);
});

test('superseded memories cannot be updated again', () => {
  const store = createStore();
  const old = store.remember('tenant-a', 'user-a', 'old');
  store.supersede('tenant-a', 'user-a', old.id, 'new');
  assert.throws(() => store.update('tenant-a', 'user-a', old.id, { content: 'bad' }), ConflictError);
});

test('contradict marks old fact and records replacement link', () => {
  const store = createStore();
  const old = store.remember('tenant-a', 'user-a', 'is vegetarian');
  const next = store.contradict('tenant-a', 'user-a', old.id, 'eats meat');
  assert.equal(store.retrieve('tenant-a', 'user-a', old.id).status, MEMORY_STATUS.CONTRADICTED);
  assert.equal(next.record.contradicts, old.id);
});

test('forget hides memory from retrieval but retains provenance', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'sensitive fact');
  store.forget('tenant-a', 'user-a', id);
  assert.throws(() => store.retrieve('tenant-a', 'user-a', id), NotFoundError);
  assert.equal(store.provenance('tenant-a', 'user-a', id).at(-1).operation, 'forget');
});

test('confidence must be between zero and one', () => {
  const store = createStore();
  assert.throws(() => store.remember('tenant-a', 'user-a', 'x', { confidence: 1.1 }), ValidationError);
  assert.throws(() => store.remember('tenant-a', 'user-a', 'x', { confidence: -0.1 }), ValidationError);
});

test('required identifiers and content cannot be blank', () => {
  const store = createStore();
  assert.throws(() => store.remember(' ', 'user-a', 'x'), ValidationError);
  assert.throws(() => store.remember('tenant-a', 'user-a', '  '), ValidationError);
});

test('plain object validation rejects arrays and class instances', () => {
  const store = createStore();
  assert.throws(() => store.remember('tenant-a', 'user-a', 'x', { tags: [] }), ValidationError);
  class Custom {}
  assert.throws(() => store.remember('tenant-a', 'user-a', 'x', { metadata: new Custom() }), ValidationError);
});

test('returned records are cloned and cannot mutate stored state', () => {
  const store = createStore();
  const result = store.remember('tenant-a', 'user-a', 'immutable', { metadata: { nested: { value: 1 } } });
  result.record.metadata.nested.value = 999;
  assert.equal(store.retrieve('tenant-a', 'user-a', result.id).metadata.nested.value, 1);
});

test('update idempotency rejects a different update payload', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'old');
  store.update('tenant-a', 'user-a', id, { content: 'one' }, { idempotencyKey: 'u1' });
  assert.throws(() => store.update('tenant-a', 'user-a', id, { content: 'two' }, { idempotencyKey: 'u1' }), IdempotencyError);
});

test('forgotten memories cannot be forgotten twice', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'fact');
  store.forget('tenant-a', 'user-a', id);
  assert.throws(() => store.forget('tenant-a', 'user-a', id), ConflictError);
});


test('updates without idempotency keys are not cached', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'v1');
  store.update('tenant-a', 'user-a', id, { content: 'v2' });
  const result = store.update('tenant-a', 'user-a', id, { content: 'v3' });
  assert.equal(result.record.content, 'v3');
  assert.equal(result.record.version, 3);
});

test('forget without idempotency key is not silently replayed', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'fact');
  store.forget('tenant-a', 'user-a', id);
  assert.throws(() => store.forget('tenant-a', 'user-a', id), ConflictError);
});

test('supersede without idempotency key cannot be replayed', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'old');
  store.supersede('tenant-a', 'user-a', id, 'new');
  assert.throws(() => store.supersede('tenant-a', 'user-a', id, 'newer'), ConflictError);
});

test('contradict without idempotency key cannot be replayed', () => {
  const store = createStore();
  const { id } = store.remember('tenant-a', 'user-a', 'old');
  store.contradict('tenant-a', 'user-a', id, 'new');
  assert.throws(() => store.contradict('tenant-a', 'user-a', id, 'newer'), ConflictError);
});
