import test from 'node:test';
import assert from 'node:assert/strict';
import { companyMediaObjectPath, validateCompanyMediaObjectPath, validateCompanyMediaUpload } from '../api/company-media-core.js';

test('validates supported reference media and bounded sizes', () => {
  assert.equal(validateCompanyMediaUpload({task_id:1,company_id:2,filename:'drive.mp4',content_type:'video/mp4',size_bytes:1024}).media_type,'video');
  assert.equal(validateCompanyMediaUpload({task_id:1,company_id:2,filename:'drive.mp4',content_type:'video/mp4',size_bytes:1024,upload_order:7}).upload_order,7);
  assert.throws(()=>validateCompanyMediaUpload({task_id:1,company_id:2,filename:'drive.mp4',content_type:'video/mp4',size_bytes:1024,upload_order:100}),/upload_order/);
  assert.equal(validateCompanyMediaUpload({task_id:1,company_id:2,filename:'ref.webp',content_type:'image/webp',size_bytes:1024}).media_type,'image');
  assert.throws(()=>validateCompanyMediaUpload({task_id:1,company_id:2,filename:'drive.mp4',content_type:'video/mp4',size_bytes:50*1024*1024+1}),/50 MB/);
  assert.throws(()=>validateCompanyMediaUpload({task_id:1,company_id:2,filename:'ref.png',content_type:'image/jpeg',size_bytes:100}),/matching content_type/);
  assert.throws(()=>validateCompanyMediaUpload({task_id:1,company_id:2,filename:'../drive.mp4',content_type:'video/mp4',size_bytes:100}),/safe basename/);
});

test('media object keys are task/company scoped and traversal-safe', () => {
  const path=companyMediaObjectPath({companyId:2,taskId:1,uploadId:'123e4567-e89b-12d3-a456-426614174000',filename:'drive.mp4'});
  assert.equal(path,'company/2/tasks/1/123e4567-e89b-12d3-a456-426614174000/drive.mp4');
  assert.equal(validateCompanyMediaObjectPath(path,2,1),path);
  assert.throws(()=>validateCompanyMediaObjectPath(path,3,1),/outside this task\/company scope/);
  assert.throws(()=>validateCompanyMediaObjectPath('company/2/tasks/1/../drive.mp4',2,1),/Invalid media object path/);
});
