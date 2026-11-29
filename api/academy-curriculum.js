export function buildAcademyAssignment(agent, profile, started) {
  return [
    'ACADEMY PRACTICAL ASSESSMENT',
    'Agent: ' + agent.name,
    'Role: ' + agent.role,
    'Training level: ' + profile.training_level,
    'Track: ' + started.track,
    'Produce one complete, practical role-specific work sample for Autopolis Royal.',
  ].join('\n');
}
