export function getTrackForAssignment() {
  return { status: 'needs_review', reason: 'unmapped' };
}

export function listAcademyTracks() {
  return [];
}

export function buildAcademyRosterAudit() {
  return { candidates: [], summary: {} };
}
