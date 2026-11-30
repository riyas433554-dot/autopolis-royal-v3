import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolveMediaInputPath } from './input-path.js';

test('FFmpeg resolves the exact requested input path within the project', async () => {
  const root='/tmp/task-work';
  const found=path.resolve(root,'project/assets/clip.mp4');
  const result=await resolveMediaInputPath({root,projectPath:'project',inputPaths:['assets/clip.mp4'],isFile:async candidate=>candidate===found});
  assert.equal(result,found);
});

test('FFmpeg does not fall back to another media file when requested path is missing', async () => {
  const root='/tmp/task-work',wrong=path.resolve(root,'other.mp4');
  await assert.rejects(
    resolveMediaInputPath({root,inputPaths:['requested.mp4'],isFile:async candidate=>candidate===wrong}),
    /Exact attached FFmpeg input path was not found/
  );
});

test('FFmpeg requires an explicit input path instead of selecting the first media file', async () => {
  await assert.rejects(
    resolveMediaInputPath({root:'/tmp/task-work',inputPaths:[],isFile:async()=>true}),
    /set the exact input_path/
  );
});

test('FFmpeg input path rejects traversal', async () => {
  await assert.rejects(
    resolveMediaInputPath({root:'/tmp/task-work',inputPaths:['../outside.mp4'],isFile:async()=>true}),
    /Unsafe media input path/
  );
});

test('FFmpeg input path rejects Windows traversal separators', async () => {
  await assert.rejects(
    resolveMediaInputPath({root:'/tmp/task-work',inputPaths:['..\\outside.mp4'],isFile:async()=>true}),
    /Unsafe media input path/
  );
});
