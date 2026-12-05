import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFinalizationMessages } from '../agent-finalizer.js';

test('finalizer preserves tool results and asks for a complete deliverable', () => {
  const history = [
    { role: 'assistant', content: null, tool_calls: [{ id: 'call-1' }] },
    { role: 'tool', tool_call_id: 'call-1', content: '{"ok":true,"path":"audit.md"}' },
  ];

  const messages = buildFinalizationMessages(history, {
    title: 'Vyom Android architecture audit',
    description: 'Document the current architecture and risks.',
  });

  assert.deepEqual(messages.slice(0, history.length), history);
  assert.equal(messages.at(-1).role, 'user');
  assert.match(messages.at(-1).content, /Vyom Android architecture audit/);
  assert.match(messages.at(-1).content, /tool results/i);
  assert.match(messages.at(-1).content, /complete final deliverable/i);
  assert.match(messages.at(-1).content, /plan, review/i);
  assert.match(messages.at(-1).content, /unified patch containing both changes/i);
});

test('finalizer does not mutate the original message history', () => {
  const history = [{ role: 'user', content: 'Do the task' }];
  const messages = buildFinalizationMessages(history, { title: 'Test task', description: '' });

  assert.equal(history.length, 1);
  assert.equal(messages.length, 2);
});
