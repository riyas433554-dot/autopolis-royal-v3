const BUCKET='autopolis-media-tool-inputs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_FILE=50*1024*1024;
const TYPES={
 '.blend':['application/octet-stream'],
 '.mp4':['video/mp4','application/octet-stream'],
 '.mov':['video/quicktime','application/octet-stream'],
 '.mkv':['video/x-matroska','application/octet-stream'],
 '.webm':['video/webm','application/octet-stream'],
 '.wav':['audio/wav','audio/x-wav','application/octet-stream'],
 '.mp3':['audio/mpeg','application/octet-stream'],
 '.ogg':['audio/ogg','application/octet-stream'],
 '.flac':['audio/flac','application/octet-stream'],
 '.aac':['audio/aac','application/octet-stream'],
 '.m4a':['audio/mp4','audio/x-m4a','application/octet-stream'],
 '.avi':['video/x-msvideo','application/octet-stream'],
 '.mpeg':['video/mpeg','application/octet-stream'],
 '.mpg':['video/mpeg','application/octet-stream'],
 '.png':['image/png','application/octet-stream'],
 '.jpg':['image/jpeg','application/octet-stream'],
 '.jpeg':['image/jpeg','application/octet-stream'],
 '.webp':['image/webp','application/octet-stream'],
 '.tif':['image/tiff','application/octet-stream'],
 '.tiff':['image/tiff','application/octet-stream'],
 '.exr':['image/x-exr','application/octet-stream'],
 '.glb':['model/gltf-binary','application/octet-stream'],
 '.gltf':['model/gltf+json','application/json','text/plain','application/octet-stream'],
 '.zip':['application/zip','application/x-zip-compressed','application/octet-stream'],
 '.svg':['image/svg+xml','text/plain','application/octet-stream'],
 '.obj':['text/plain','application/octet-stream'],
 '.mtl':['text/plain','application/octet-stream'],
 '.gd':['text/plain','application/octet-stream'],
 '.tscn':['text/plain','application/octet-stream'],
 '.tres':['text/plain','application/octet-stream'],
 '.py':['text/plain','text/x-python','application/octet-stream'],
 '.godot':['text/plain','application/octet-stream'],
};
function ownerAuthorized(req,env) {
 const token=String(env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN||'');
 return Boolean(req.ownerAuthenticated||(token&&req.headers?.authorization==='Bearer '+token));
}
function validTaskId(value){const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:null;}
function validAssetId(value){const id=String(value||'').trim();return UUID.test(id)?id:null;}
function validateFile(fileName,mimeType,sizeValue) {
 const name=String(fileName||'').trim(),mime=String(mimeType||'application/octet-stream').toLowerCase(),size=Number(sizeValue);
 if(!name||name.length>120||name!==name.split(/[\\/]/).pop()||name.startsWith('.')||name.includes('..')||
    !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$/.test(name)) throw new Error('Invalid media file name');
 const ext=name.slice(name.lastIndexOf('.')).toLowerCase(),allowed=TYPES[ext];
 if(!allowed)throw new Error('Unsupported media input extension');
 if(!allowed.includes(mime))throw new Error('Media MIME type does not match file extension');
 if(!Number.isSafeInteger(size)||size<1||size>MAX_FILE)throw new Error('Media input must be between 1 byte and 50 MB');
 return {file_name:name,mime_type:mime,size_bytes:size};
}
async function ensureBucket(storage) {
 const {error}=await storage.getBucket(BUCKET);if(!error)return;
 const {error:createError}=await storage.createBucket(BUCKET,{public:false,fileSizeLimit:'50MB'});
 if(createError&&!/already exists|duplicate/i.test(String(createError.message||createError)))throw createError;
}
export function createMediaToolInputHandler({supabaseClient,env=process.env,logger=console}={}) {
 if(!supabaseClient||typeof supabaseClient.rpc!=='function')throw new TypeError('supabaseClient with rpc() is required');
 return async function handler(req,res) {
  res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
  if(req.method==='OPTIONS')return res.status(204).end();
  if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Method not allowed'});
  if(!ownerAuthorized(req,env))return res.status(401).json({error:'Owner lifecycle token required'});
  try {
   const body=req.method==='GET'?req.query||{}:req.body||{},action=String(body.action||'list'),taskId=validTaskId(body.task_id);
   if(!taskId)return res.status(400).json({error:'Valid task_id required'});
   if(action==='list') {
    const {data,error}=await supabaseClient.rpc('get_media_tool_task_assets_for_company',{p_task_id:taskId,p_company_id:Number(body.company_id||0)});
    if(error)throw error;
    return res.status(200).json({ok:true,assets:Array.isArray(data)?data:[]});
   }
   if(action==='upload_url') {
    let file;
    try { file=validateFile(body.file_name,body.mime_type,body.size_bytes); }
    catch(error) { return res.status(400).json({error:String(error?.message||error)}); }
    const {data:asset,error}=await supabaseClient.rpc('create_media_tool_task_asset',{
     p_task_id:taskId,p_file_name:file.file_name,p_mime_type:file.mime_type,p_size_bytes:file.size_bytes,
    });
    if(error)throw error;
    if(!asset?.asset_id||!asset?.object_path)throw new Error('Private media asset record was not created');
    await ensureBucket(supabaseClient.storage);
    const {data,error:signError}=await supabaseClient.storage.from(BUCKET).createSignedUploadUrl(asset.object_path,{upsert:false});
    if(signError)throw signError;
    if(!data?.signedUrl)throw new Error('Storage did not return a signed upload URL');
    return res.status(200).json({ok:true,asset_id:asset.asset_id,relative_path:asset.relative_path,
     object_path:asset.object_path,size_bytes:file.size_bytes,signed_url:data.signedUrl,token:data.token||null});
   }
   if(action==='confirm_upload') {
    const assetId=validAssetId(body.asset_id);if(!assetId)return res.status(400).json({error:'Valid asset_id required'});
    const {data:asset,error:assetError}=await supabaseClient.rpc('get_media_tool_task_asset_for_owner',{p_task_id:taskId,p_asset_id:assetId});
    if(assetError)throw assetError;if(!asset)return res.status(404).json({error:'Media input asset not found for task'});
    const folder='media-inputs/task-'+taskId+'/'+assetId;
    const {data:files,error:listError}=await supabaseClient.storage.from(BUCKET).list(folder,{search:asset.file_name});
    if(listError)throw listError;
    const uploaded=(Array.isArray(files)?files:[]).find(file=>file.name===asset.file_name);
    const uploadedSize=Number(uploaded?.metadata?.size??uploaded?.size);
    if(!uploaded||uploadedSize!==Number(asset.size_bytes))return res.status(409).json({error:'Uploaded object is missing or its size does not match the declared asset'});
    const {data:confirmed,error}=await supabaseClient.rpc('confirm_media_tool_task_asset',{p_task_id:taskId,p_asset_id:assetId,p_size_bytes:uploadedSize});
    if(error)throw error;if(confirmed!==true)return res.status(409).json({error:'Asset confirmation was not accepted'});
    return res.status(200).json({ok:true,uploaded:true,asset_id:assetId});
   }
   return res.status(400).json({error:'Unsupported media input action'});
  } catch(error) {
   logger.error('Media input API failed:',String(error?.message||error).slice(0,400));
   return res.status(500).json({error:'Could not process private media input'});
  }
 };
}
export { validateFile, validTaskId, validAssetId };
