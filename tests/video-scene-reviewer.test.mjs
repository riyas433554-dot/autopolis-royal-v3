import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runSceneAgent } from '../scripts/video_scene_agents.mjs';

test('reviewer retries malformed output once then accepts schema-valid JSON with pinned model', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vision-review-'));
  const image=path.join(dir,'still.png');
  await fs.writeFile(image,Buffer.from([1,2,3]));
  let calls=0;
  const result=await runSceneAgent({action:'reviewer',still_path:image,shot:{shot_id:'shot-01'},iteration:1},{
    config:{apiKey:'local-test',model:'google/gemini-2.5-flash',provider:'custom',endpoint:'http://127.0.0.1:3001/v1/chat/completions'},
    callCompletion:async (_config,_messages,maxTokens,options)=>{
      calls++;
      assert.equal(maxTokens,1800);
      assert.equal(options.temperature,0.1);
      assert.deepEqual(options.responseFormat,{type:'json_object'});
      const content=calls===1?'not json':JSON.stringify({scores:{composition:8,lighting:8,fog:8,architecture:8,visual_clarity:8},fixes:['Refine skyline silhouette','Increase fog depth separation','Balance practical light intensity'],pass:true,summary:'Clear skyline, haze and lights'});
      return {model:'google/gemini-2.5-flash',choices:[{message:{content}}]};
    }
  });
  assert.equal(calls,2);
  assert.equal(result.review.pass,true);
  assert.equal(result.runtime.model,'google/gemini-2.5-flash');
  assert.equal(result.runtime.attempts,2);
  await fs.rm(dir,{recursive:true,force:true});
});

test('reviewer fails closed after exactly one invalid-response retry', async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'vision-review-fail-'));
  const image=path.join(dir,'still.png');
  await fs.writeFile(image,Buffer.from([1,2,3]));
  let calls=0;
  await assert.rejects(()=>runSceneAgent({action:'reviewer',still_path:image,shot:{},iteration:1},{
    config:{apiKey:'local-test',model:'google/gemini-2.5-flash',provider:'custom',endpoint:'http://127.0.0.1:3001/v1/chat/completions'},
    callCompletion:async()=>{calls++;return {choices:[{message:{content:'not json'}}]};}
  }),/review_failed/);
  assert.equal(calls,2);
  await fs.rm(dir,{recursive:true,force:true});
});
