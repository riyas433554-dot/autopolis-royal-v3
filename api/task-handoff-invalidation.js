export async function invalidateDownstreamHandoffs(supabase, upstreamTaskId, reason, excludeDependencyId = null) {
  const startId = Number(upstreamTaskId);
  if (!Number.isInteger(startId) || startId <= 0) throw new Error('Valid upstream task id required');
  const queue = [startId];
  const visited = new Set();

  while (queue.length) {
    const currentId = queue.shift();
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    const { data: edges, error } = await supabase.from('task_dependencies')
      .select('id,task_id,handoff_status').eq('depends_on_task_id', currentId);
    if (error) throw error;
    for (const edge of edges || []) {
      if (excludeDependencyId !== null && Number(edge.id) === Number(excludeDependencyId)) {
        queue.push(Number(edge.task_id));
        continue;
      }
      if (edge.handoff_status === 'accepted' || edge.handoff_status === 'submitted') {
        const { error: updateError } = await supabase.from('task_dependencies')
          .update({
            handoff_status: 'stale',
            accepted_at: null,
            accepted_by: null,
            rejection_reason: String(reason || 'Upstream artifact changed').slice(0, 2000),
          }).eq('id', edge.id).in('handoff_status', ['accepted', 'submitted']);
        if (updateError) throw updateError;
      }
      queue.push(Number(edge.task_id));
    }
  }
}
