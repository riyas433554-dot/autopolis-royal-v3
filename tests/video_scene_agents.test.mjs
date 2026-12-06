import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {runSceneAgent} from '../scripts/video_scene_agents.mjs';
test('Scene Artist uses existing LLM runtime',async()=>{const r=await runSceneAgent({action:'scene_artist'},{config:{apiKey:'x',model:'x'},callCompletion:async()=>({choices:[{message:{content:'import bpy'}}]})});assert.equal(r.available,true);assert.match(r.source,/import bpy/);});
test('Reviewer sends still image and validates JSON',async()=>{const d=await fs.mkdtemp(path.join(os.tmpdir(),'review-')),p=path.join(d,'still.png');await fs.writeFile(p,Buffer.from([137,80,78,71]));const r=await runSceneAgent({action:'reviewer',still_path:p},{config:{apiKey:'x',model:'x'},callCompletion:async(_c,m)=>{assert.ok(m[1].content[1].image_url.url.startsWith('data:image/png;base64,'));return {choices:[{message:{content:'{"approved":true,"issues":[],"fixes":[],"score":9}'}}]}}});assert.equal(r.review.approved,true);await fs.rm(d,{recursive:true,force:true});});
test('No credentials means no LLM claim',async()=>{assert.equal((await runSceneAgent({action:'scene_artist'},{config:{apiKey:'',model:''}})).available,false);});