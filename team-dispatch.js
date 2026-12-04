export function selectTasksForWorker(tasks, workerId) {
  const id = Number(workerId);
  if (!Number.isSafeInteger(id) || id < 0) return [];

  return (Array.isArray(tasks) ? tasks : []).filter(task => {
    if (task.worker_slot === null || task.worker_slot === undefined) return id === 0;
    return Number(task.worker_slot) === id;
  });
}
