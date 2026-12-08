import fs from 'node:fs/promises';
import {getLlmConfig,callChatCompletion,responseText} from '../api/llm-runtime.js';
export async function runSceneAgent(input,deps={}) {
 const config=deps.config||getLlmConfig(); const complete=deps.callCompletion||callChatCompletion;
 if(!config.apiKey||!config.model)return {available:false,reason:'LLM runtime is not configured'};
 let messages;
 if(input.action==='scene_artist') messages=[{role:'system',content:'Return only a complete runnable Blender scene.py. Preserve shot layout, CLI arguments and progressive step controls. You MUST load the CC0 asset manifest from AUTOPOLIS_ASSET_MANIFEST, import its glTF architecture, street-lamp and covered-car meshes with bpy.ops.import_scene.gltf, append both texture .blend materials, load its HDRI, and report model counts in AUTOPOLIS_SCENE_QC. Do not recreate buildings, cars or lamps with primitive cubes. No subprocess, network imports, eval, exec or dynamic imports.'},{role:'user',content:JSON.stringify(input)}];
 else if(input.action==='reviewer'){const image=await fs.readFile(input.still_path);messages=[{role:'system',content:'Review this Blender still against shot/reference. Return JSON with approved boolean, issues array, fixes array, score number.'},{role:'user',content:[{type:'text',text:JSON.stringify(input)},{type:'image_url',image_url:{url:'data:image/png;base64,'+image.toString('base64')}}]}];}
 else throw new Error('Unsupported scene agent action');
 const payload=await complete(config,messages,input.action==='scene_artist'?8000:2048,{temperature:0.2}); const response=responseText(payload);
 if(!response)throw new Error('Empty LLM response');
 if(input.action==='scene_artist')return {available:true,source:response,runtime:{provider:config.provider,model:config.model,endpoint:config.endpoint,wire_format:'openai-chat-completions'}};
 const review=JSON.parse(response.slice(response.indexOf('{'),response.lastIndexOf('}')+1));
 if(typeof review.approved!=='boolean'||!Array.isArray(review.issues)||!Array.isArray(review.fixes))throw new Error('Invalid reviewer JSON');
 return {available:true,review,runtime:{provider:config.provider,model:config.model,endpoint:config.endpoint,wire_format:'openai-chat-completions',image_input:true}};
}
async function main(){const a=process.argv.slice(2),i=a.indexOf('--input'),o=a.indexOf('--output');if(i<0||o<0)throw new Error('Usage: --input file --output file');const result=await runSceneAgent(JSON.parse(await fs.readFile(a[i+1],'utf8')));await fs.writeFile(a[o+1],JSON.stringify(result,null,2)+'\n');if(!result.available)process.exitCode=3;}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href)main().catch(e=>{console.error(e.stack||String(e));process.exitCode=1;});