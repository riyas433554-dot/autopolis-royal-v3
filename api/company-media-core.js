const VIDEO_TYPES = new Map([
  ['.mp4', 'video/mp4'], ['.mov', 'video/quicktime'], ['.webm', 'video/webm'],
]);
const IMAGE_TYPES = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'],
]);
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function validateCompanyMediaUpload(input = {}) {
  const taskId = Number(input.task_id);
  const companyId = Number(input.company_id);
  const filename = typeof input.filename === 'string' ? input.filename.trim() : '';
  const contentType = typeof input.content_type === 'string' ? input.content_type.trim().toLowerCase() : '';
  const sizeBytes = Number(input.size_bytes);\n  const uploadOrder = input.upload_order === undefined ? 0 : Number(input.upload_order);
  if (!Number.isSafeInteger(taskId) || taskId <= 0 || !Number.isSafeInteger(companyId) || companyId <= 0) {
    throw new Error('task_id and company_id must be positive integers');
  }
  if (!filename || filename.length > 120 || filename === '.' || filename === '..' ||
      filename.includes('/') || filename.includes('\\') || filename.includes(String.fromCharCode(0)) ||
      filename.includes(String.fromCharCode(10)) || filename.includes(String.fromCharCode(13)) ||
      filename.startsWith('.')) {
    throw new Error('filename must be a safe basename');
  }
  const dot = filename.lastIndexOf('.');
  const extension = dot >= 0 ? filename.slice(dot).toLowerCase() : '';
  const expectedType = VIDEO_TYPES.get(extension) || IMAGE_TYPES.get(extension);
  if (!expectedType || contentType !== expectedType) {
    throw new Error('Only MP4/MOV/WebM video and PNG/JPEG/WebP image files with matching content_type are allowed');
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) throw new Error('size_bytes must be a positive integer');\n  if (!Number.isSafeInteger(uploadOrder) || uploadOrder < 0 || uploadOrder > 99) throw new Error('upload_order must be an integer from 0 to 99');
  const isVideo = VIDEO_TYPES.has(extension);
  const limit = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (sizeBytes > limit) throw new Error((isVideo ? 'Video' : 'Image') + ' exceeds the ' + Math.floor(limit / 1024 / 1024) + ' MB per-file limit');
  return { task_id: taskId, company_id: companyId, filename, content_type: expectedType, size_bytes: sizeBytes, upload_order: uploadOrder, media_type: isVideo ? 'video' : 'image' };
}

export function companyMediaObjectPath({ companyId, taskId, uploadId, filename }) {
  if (!Number.isSafeInteger(Number(companyId)) || Number(companyId) <= 0 ||
      !Number.isSafeInteger(Number(taskId)) || Number(taskId) <= 0 ||
      !/^[0-9a-f-]{36}$/i.test(String(uploadId))) throw new Error('Invalid company media object identity');
  const valid = validateCompanyMediaUpload({ company_id: companyId, task_id: taskId, filename,
    content_type: (VIDEO_TYPES.get(filename.slice(filename.lastIndexOf('.')).toLowerCase()) ||
      IMAGE_TYPES.get(filename.slice(filename.lastIndexOf('.')).toLowerCase())), size_bytes: 1 });
  return 'company/' + Number(companyId) + '/tasks/' + Number(taskId) + '/' + String(uploadId).toLowerCase() + '/' + valid.filename;
}

export function validateCompanyMediaObjectPath(path, companyId, taskId) {
  if (typeof path !== 'string' || path.length > 400 || path.includes('\\0') ||
      path.startsWith('/') || path.split('/').some(segment => !segment || segment === '.' || segment === '..')) {
    throw new Error('Invalid media object path');
  }
  const prefix = 'company/' + Number(companyId) + '/tasks/' + Number(taskId) + '/';
  if (!path.startsWith(prefix)) throw new Error('Media object is outside this task/company scope');
  const rest = path.slice(prefix.length).split('/');
  if (rest.length !== 2 || !/^[0-9a-f-]{36}$/i.test(rest[0])) throw new Error('Invalid media object path');
  validateCompanyMediaUpload({ task_id: taskId, company_id: companyId, filename: rest[1],
    content_type: (VIDEO_TYPES.get(rest[1].slice(rest[1].lastIndexOf('.')).toLowerCase()) ||
      IMAGE_TYPES.get(rest[1].slice(rest[1].lastIndexOf('.')).toLowerCase())), size_bytes: 1 });
  return path;
}
