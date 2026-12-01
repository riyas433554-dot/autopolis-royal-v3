import test from 'node:test';
import assert from 'node:assert/strict';
import { companyMediaOutputPath, validateCompanyMediaOutput, validateCompanyMediaOutputPath } from '../api/company-media-output-core.js';

const base={task_id:7,company_id:12,job_id:'job-123',size_bytes:1024,sha256:'a'.repeat(64)};

test('validates bounded MP4 output receipt metadata',()=>{
  assert.equal(validateCompanyMediaOutput(base).size_bytes,1024);
  assert.throws(()=>validateCompanyMediaOutput({...base,size_bytes:100*1024*1024+1}),/100 MB/);
  assert.throws(()=>validateCompanyMediaOutput({...base,sha256:'bad'}),/64-character/);
  assert.throws(()=>validateCompanyMediaOutput({...base,job_id:'../other'}),/job_id/);
});

test('output object paths are bound to company, task and job',()=>{
  const path=companyMediaOutputPath({companyId:12,taskId:7,jobId:'job-123',uploadId:'123e4567-e89b-12d3-a456-426614174000'});
  assert.equal(validateCompanyMediaOutputPath(path,base),path);
  assert.throws(()=>validateCompanyMediaOutputPath(path,{...base,company_id:13}),/outside this task\/company\/job scope/);
  assert.throws(()=>validateCompanyMediaOutputPath(path.replace('render.mp4','secret.txt'),base),/Invalid company media output path/);
});
