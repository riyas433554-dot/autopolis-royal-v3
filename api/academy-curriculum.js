const PRACTICALS = [
  {
    title: 'Research and evidence synthesis',
    focus: 'Turn the role brief into a source-aware decision brief. Separate verified facts, assumptions and unknowns; explain how each important claim would be checked.',
  },
  {
    title: 'Design and implementation plan',
    focus: 'Produce a concrete design with interfaces, dependencies, acceptance criteria and a staged implementation plan. Identify one alternative and justify the choice.',
  },
  {
    title: 'Production deliverable',
    focus: 'Create the most useful role-specific artifact possible in the response: structured source, specification, workflow, script, storyboard, test plan or client-ready draft.',
  },
  {
    title: 'Quality and failure analysis',
    focus: 'Review a plausible failure scenario, find root causes, define regression checks and provide a corrected version of the deliverable.',
  },
  {
    title: 'Security, reliability and rights',
    focus: 'Threat-model the work, check privacy/licensing/safety constraints, define recovery behavior and add a risk-ranked mitigation checklist.',
  },
  {
    title: 'Handoff and independent review',
    focus: 'Deliver a production handoff with versioned assumptions, acceptance evidence, unresolved blockers, reproducible verification steps and a reviewer checklist.',
  },
];

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(label + ' must be a positive integer');
  return number;
}

export function buildAcademyAssignment(agent, profile, started) {
  const level = Number(profile?.training_level);
  if (!Number.isInteger(level) || level < 0) throw new Error('training_level must be a non-negative integer');
  const cycle = positiveInteger(started?.cycle_number, 'cycle_number');
  const practical = PRACTICALS[(cycle - 1) % PRACTICALS.length];
  const tier = level === 0 ? 'Foundation' : level <= 2 ? 'Intermediate' : level <= 5 ? 'Advanced' : 'Expert';
  const requirements = level === 0
    ? 'Demonstrate a correct, complete baseline artifact and a clear self-check.'
    : level <= 2
      ? 'Include at least 3 acceptance criteria, one meaningful alternative, 3 reproducible tests and one edge case.'
      : level <= 5
        ? 'Include 5 acceptance criteria, at least 5 reproducible tests, 3 edge cases, failure recovery and a measurable quality target.'
        : 'Deliver a production-grade multi-part artifact with a traceable evidence ledger, 8 reproducible tests, 5 edge cases, rollback/recovery, and an independent reviewer checklist. Explicitly identify what cannot be verified in this model-only environment.';
  return [
    'ACADEMY PRACTICAL ASSESSMENT — ' + tier + ' LEVEL ' + level,
    'Agent: ' + String(agent?.name || 'Unnamed agent'),
    'Role: ' + String(agent?.role || 'General practical role'),
    'Department: ' + String(agent?.department || 'General'),
    'Training track: ' + String(started?.track || profile?.training_track || 'foundation-practical'),
    'Cycle: ' + cycle + ' (new curriculum practical; do not reuse a previous generic answer)',
    '',
    'LESSON FOCUS: ' + practical.title,
    practical.focus,
    '',
    'TASK: Produce one complete, practical role-specific work sample for Autopolis Royal. Apply the role instructions and the company/building context when assigned. Make the deliverable concrete and reusable; do not merely describe what you would do.',
    '',
    'LEVEL REQUIREMENTS: ' + requirements,
    '',
    'MANDATORY SUBMISSION:',
    '- The actual deliverable or source content, not only a plan.',
    '- Assumptions and facts separated clearly; do not invent sources, test results, tool execution or external actions.',
    '- Validation checklist with exact reproducible steps and expected results.',
    '- Known limitations and the next remediation step for each important gap.',
    '- Safety, privacy, licensing and quality checks relevant to the role.',
    '',
    'Do not claim that a build, render, deployment, publication, client contact or external tool run occurred unless this runtime returned direct evidence. If a tool is unavailable, produce the best scoped artifact and mark that verification as blocked.'
  ].join('\n');
}
