export const MAX_WORKER_SLOTS = 60;

export function selectTasksForWorker(tasks, workerId) {
  const id = Number(workerId);
  if (!Number.isSafeInteger(id) || id < 0 || id >= MAX_WORKER_SLOTS) return [];

  return (Array.isArray(tasks) ? tasks : []).filter(task => {
    if (!task || typeof task !== 'object') return false;
    const slot = task.worker_slot;
    if (slot === null || slot === undefined) return id === 0;
    return Number.isInteger(slot) && slot >= 0 && slot < MAX_WORKER_SLOTS && slot === id;
  });
}


export function filterTasksByWorkerSlot(query, workerId) {
  const id = Number(workerId);
  if (!Number.isSafeInteger(id) || id < 0 || id >= MAX_WORKER_SLOTS) {
    return query.eq('worker_slot', -1);
  }
  if (id === 0) {
    return query.or('worker_slot.is.null,worker_slot.eq.0');
  }
  return query.eq('worker_slot', id);
}


export function isMaintenanceWorker(workerId) {
  const id = Number(workerId);
  return Number.isSafeInteger(id) && id === 0;
}
