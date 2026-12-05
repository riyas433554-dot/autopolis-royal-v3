export function buildFinalizationMessages(messages, task = {}) {
  const title = typeof task.title === 'string' && task.title.trim()
    ? task.title.trim()
    : 'Untitled task';
  const description = typeof task.description === 'string' ? task.description.trim() : '';

  const content = [
    'The tool-use phase has ended. Review the tool results already present in this conversation.',
    'Produce a complete final deliverable now. Summarize verified work, list created private artifact paths, state limitations and unresolved items, and do not claim repository changes or tests that were not actually performed.',
    'For company code tasks, a plan, review, or statement of intended future work is NOT a code deliverable. The final response must identify actual source and regression-test artifact paths, or a unified patch containing both changes.',
    'Do not call more tools. If the available evidence is insufficient, state that plainly instead of inventing details.',
    'Task title: ' + title,
    description ? 'Task description: ' + description : '',
  ].filter(Boolean).join('\n\n');

  return [...(Array.isArray(messages) ? messages : []), { role: 'user', content }];
}
