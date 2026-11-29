const REQUIRED_READY_CHECKS = [
  'tools_verified',
  'launch_backlog_complete',
  'acceptance_tests_passed',
  'deliverables_verified',
];

export function validateCompanyReadyReview(review) {
  if (!review || typeof review !== 'object' || Array.isArray(review)) {
    return { ok: false, error: 'review must be an object' };
  }
  for (const key of REQUIRED_READY_CHECKS) {
    if (review[key] !== true) return { ok: false, error: key + ' must be true before company readiness' };
  }
  if (typeof review.reviewer !== 'string' || !review.reviewer.trim()) {
    return { ok: false, error: 'reviewer is required' };
  }
  if (!Array.isArray(review.evidence_refs) || review.evidence_refs.length < 1 ||
      review.evidence_refs.some(ref => typeof ref !== 'string' || !ref.trim() || ref.length > 500)) {
    return { ok: false, error: 'at least one valid evidence_ref is required' };
  }
  const serialized = JSON.stringify(review);
  if (serialized.length > 12000) return { ok: false, error: 'review evidence exceeds 12 KB' };
  return { ok: true, review: { ...review, reviewer: review.reviewer.trim(), evidence_refs: review.evidence_refs.map(ref => ref.trim()) } };
}
