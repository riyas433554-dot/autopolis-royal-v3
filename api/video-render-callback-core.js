export function callbackMatchesSubmittedAttempt(job, jobCreatedAt, nowMs = Date.now(), toleranceMs = 30_000) {
  if (!job || job.status !== 'submitted') return false;
  const createdSeconds = Number(jobCreatedAt);
  const submittedMs = Date.parse(job.submitted_at);
  if (!Number.isFinite(createdSeconds) || createdSeconds <= 0 || !Number.isFinite(submittedMs)) return false;
  const createdMs = createdSeconds * 1000;
  return createdMs >= submittedMs - toleranceMs && createdMs <= nowMs + 60_000;
}
