const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;

export function validateCompanyMediaOutput(input = {}) {
  const taskId = Number(input.task_id);
  const companyId = Number(input.company_id);
  const jobId = typeof input.job_id === 'string' ? input.job_id.trim() : '';
  const sizeBytes = Number(input.size_bytes);
  const sha256 = typeof input.sha256 === 'string' ? input.sha256.toLowerCase() : '';
  if (!Number.isSafeInteger(taskId) || taskId <= 0 || !Number.isSafeInteger(companyId) || companyId <= 0) {
    throw new Error('task_id and company_id must be positive integers');
  }
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(jobId)) throw new Error('Invalid media worker job_id');
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_OUTPUT_BYTES) {
    throw new Error('Rendered MP4 must be between 1 byte and 100 MB');
  }
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('sha256 must be a 64-character hex digest');
  return { task_id: taskId, company_id: companyId, job_id: jobId, size_bytes: sizeBytes, sha256 };
}

export function companyMediaOutputPath({ companyId, taskId, jobId, uploadId }) {
  const validated = validateCompanyMediaOutput({ task_id: taskId, company_id: companyId, job_id: jobId, size_bytes: 1, sha256: '0'.repeat(64) });
  if (!/^[0-9a-f-]{36}$/i.test(String(uploadId))) throw new Error('Invalid output upload identity');
  return 'company/' + validated.company_id + '/tasks/' + validated.task_id + '/jobs/' + validated.job_id + '/' + String(uploadId).toLowerCase() + '/render.mp4';
}

export function validateCompanyMediaOutputPath(path, input) {
  const validated = validateCompanyMediaOutput(input);
  if (typeof path !== 'string' || path.length > 500 || path.startsWith('/') ||
      path.split('/').some(segment => !segment || segment === '.' || segment === '..') || path.includes('\\0')) {
    throw new Error('Invalid company media output path');
  }
  const prefix = 'company/' + validated.company_id + '/tasks/' + validated.task_id + '/jobs/' + validated.job_id + '/';
  if (!path.startsWith(prefix)) throw new Error('Output path is outside this task/company/job scope');
  const parts = path.slice(prefix.length).split('/');
  if (parts.length !== 2 || !/^[0-9a-f-]{36}$/i.test(parts[0]) || parts[1] !== 'render.mp4') {
    throw new Error('Invalid company media output path');
  }
  return path;
}
