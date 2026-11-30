import test from 'node:test';
import assert from 'node:assert/strict';
import { createMediaToolInputHandler } from '../api/media-tool-input-core.js';
import { isRequestAuthExempt } from '../api/owner-auth.js';

function response() {
  return { statusCode:200,setHeader(){},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;},end(){return this;} };
}
function request(body,token='owner-token') { return {method:'POST',headers:{authorization:token?'Bearer '+token:''},body}; }

test('private media input route requires the owner lifecycle token', async () => {
  const handler=createMediaToolInputHandler({supabaseClient:{rpc:async()=>({data:null,error:null})},env:{AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN:'owner-token'}});
  const res=response();await handler(request({action:'upload_url'},''),res);assert.equal(res.statusCode,401);
  assert.equal(isRequestAuthExempt('/api/media-tool-input','media-tool-input'),true);
});

test('owner can create a signed private upload URL for a bounded binary task asset', async () => {
  const calls=[];
  const storage={getBucket:async()=>({error:null}),from:bucket=>({createSignedUploadUrl:async(path,opts)=>{calls.push({bucket,path,opts});return {data:{signedUrl:'https://storage.example/signed',token:'upload-token'},error:null};}})};
  const client={storage,rpc:async(name,args)=>{calls.push({name,args});return {data:{asset_id:'00000000-0000-4000-8000-000000000071',relative_path:'assets/00000000-0000-4000-8000-000000000071/scene.blend',object_path:'media-tool-inputs/task-71/00000000-0000-4000-8000-000000000071/scene.blend',size_bytes:1024},error:null};}};
  const handler=createMediaToolInputHandler({supabaseClient:client,env:{AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN:'owner-token'}});
  const res=response();await handler(request({action:'upload_url',task_id:71,file_name:'scene.blend',mime_type:'application/octet-stream',size_bytes:1024}),res);
  assert.equal(res.statusCode,200);assert.equal(res.body.signed_url,'https://storage.example/signed');
  assert.equal(calls[0].name,'create_media_tool_task_asset');
  assert.equal(calls[1].path,'media-tool-inputs/task-71/00000000-0000-4000-8000-000000000071/scene.blend');
});

test('binary task input rejects traversal names and files over 50 MB', async () => {
  let calls=0;
  const handler=createMediaToolInputHandler({supabaseClient:{rpc:async()=>{calls++;return {data:{},error:null};}},env:{AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN:'owner-token'}});
  const traversal=response();await handler(request({action:'upload_url',task_id:1,file_name:'../secret.blend',mime_type:'application/octet-stream',size_bytes:10}),traversal);
  assert.equal(traversal.statusCode,400);
  const tooLarge=response();await handler(request({action:'upload_url',task_id:1,file_name:'huge.mp4',mime_type:'video/mp4',size_bytes:50*1024*1024+1}),tooLarge);
  assert.equal(tooLarge.statusCode,400);assert.equal(calls,0);
});

test('upload confirmation verifies actual storage size before marking asset usable', async () => {
  const assetId='00000000-0000-4000-8000-000000000072',calls=[];
  const storage={from:bucket=>({list:async(folder,opts)=>{calls.push({bucket,folder,opts});return {data:[{name:'clip.mp4',metadata:{size:'1234'}}],error:null};}})};
  const client={storage,rpc:async(name,args)=>{calls.push({name,args});if(name==='get_media_tool_task_asset_for_owner')return {data:{asset_id:assetId,task_id:72,file_name:'clip.mp4',size_bytes:1234,object_path:'media-tool-inputs/task-72/'+assetId+'/clip.mp4'},error:null};return {data:true,error:null};}};
  const handler=createMediaToolInputHandler({supabaseClient:client,env:{AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN:'owner-token'}});
  const res=response();await handler(request({action:'confirm_upload',task_id:72,asset_id:assetId}),res);
  assert.equal(res.statusCode,200);assert.equal(res.body.uploaded,true);
  assert.equal(calls[2].name,'confirm_media_tool_task_asset');
});
