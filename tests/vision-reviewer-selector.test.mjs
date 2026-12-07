import test from 'node:test';
import assert from 'node:assert/strict';
import { isVisionCandidate, rankVisionCandidates, parseReviewerJson, selectVisionReviewer } from '../tools/vision-reviewer-selector.mjs';

test('selector ranks supported non-reasoning vision families and excludes reasoning models', () => {
  const models = [
    {id:'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',vision_hint:true},
    {id:'openai/gpt-4o',vision_hint:true},
    {id:'qwen/qwen2.5-vl-72b',vision_hint:true},
    {id:'google/gemini-2.5-flash',vision_hint:true},
    {id:'meta/llama-3.2-vision',vision_hint:true},
    {id:'cohere/command-a-vision',vision_hint:true}
  ];
  assert.deepEqual(rankVisionCandidates(models), ['google/gemini-2.5-flash','qwen/qwen2.5-vl-72b','meta/llama-3.2-vision','openai/gpt-4o','cohere/command-a-vision']);
  assert.equal(isVisionCandidate(models[0]), false);
});

test('selector advances until a candidate returns grounded city JSON', async () => {
  const seen=[];
  const result=await selectVisionReviewer({config:{model:'auto'},models:[{id:'google/gemini-2.5-flash',vision_hint:true},{id:'openai/gpt-4o',vision_hint:true}],imageDataUrl:'data:image/png;base64,AA==',complete:async config=>{seen.push(config.model);if(seen.length===1)return {choices:[{message:{content:'not json'}}]};return {model:config.model,choices:[{message:{content:JSON.stringify({buildings:true,fog:true,lights:true,evidence:'Visible towers, haze and lit windows'})}}]};}});
  assert.equal(result.model,'openai/gpt-4o');
  assert.deepEqual(seen,['google/gemini-2.5-flash','openai/gpt-4o']);
});

test('reviewer parser rejects non-JSON, incomplete rubric and fake pass', () => {
  assert.throws(()=>parseReviewerJson('The image looks good'));
  assert.throws(()=>parseReviewerJson(JSON.stringify({pass:true,scores:{},fixes:['a','b','c']})));
  assert.throws(()=>parseReviewerJson(JSON.stringify({pass:true,scores:{composition:8,lighting:8,fog:8,architecture:8,visual_clarity:8},fixes:['a','b']})));
});
