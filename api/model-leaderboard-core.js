export function buildModelLeaderboard(rows = []) {
  const groups = new Map();
  for (const row of rows) {
    const agentId = Number(row.agent_id);
    if (!Number.isInteger(agentId) || agentId <= 0 || !row.provider || !row.model) continue;
    const key = [agentId, row.provider, row.model].join('\u0000');
    if (!groups.has(key)) {
      groups.set(key, {
        agent_id: agentId,
        agent_name: row.agent?.name || 'Agent #' + agentId,
        role: row.agent?.role || 'Role not set',
        provider: String(row.provider),
        model: String(row.model),
        attempts: 0,
        succeeded: 0,
        failed: 0,
        durations: [],
      });
    }
    const item = groups.get(key);
    item.attempts++;
    if (['succeeded', 'success', 'completed'].includes(String(row.status).toLowerCase())) item.succeeded++;
    else if (['failed', 'error'].includes(String(row.status).toLowerCase())) item.failed++;
    const start = Date.parse(row.started_at || '');
    const end = Date.parse(row.completed_at || '');
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) item.durations.push((end - start) / 1000);
  }
  return [...groups.values()].map(item => ({
    agent_id: item.agent_id,
    agent_name: item.agent_name,
    role: item.role,
    provider: item.provider,
    model: item.model,
    attempts: item.attempts,
    succeeded: item.succeeded,
    failed: item.failed,
    completed_runs: item.succeeded + item.failed,
    success_rate: item.succeeded + item.failed ? Math.round(item.succeeded / (item.succeeded + item.failed) * 1000) / 10 : null,
    average_duration_seconds: item.durations.length
      ? Math.round(item.durations.reduce((sum, value) => sum + value, 0) / item.durations.length * 10) / 10
      : null,
    verifier_pass_rate: null,
  })).sort((a, b) => b.success_rate - a.success_rate || b.succeeded - a.succeeded || a.agent_name.localeCompare(b.agent_name));
}
