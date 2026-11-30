import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolveMediaInputPath, resolveBlenderScenePath } from './input-path.js';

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

test('Blender selects the explicitly requested scene when multiple .blend/.py files exist', async () => {
  const root='/tmp/task-work';
  const selected=path.resolve(root,'scenes/shot.blend');
  const unrelated=path.resolve(root,'scenes/other.py');
  const result=await resolveBlenderScenePath({
    root,inputPaths:['scenes/shot.blend'],scenePaths:[unrelated,selected],
  });
  assert.equal(result,selected);
});

test('Blender rejects missing requested scene instead of falling back to another scene', async () => {
  const root='/tmp/task-work';
  const unrelated=path.resolve(root,'scenes/other.blend');
  await assert.rejects(
    resolveBlenderScenePath({root,inputPaths:['scenes/requested.blend'],scenePaths:[unrelated]}),
    /Exact attached FFmpeg input path was not found/
  );
});

test('Blender scene resolver rejects non-scene files even when path exists', async () => {
  const root='/tmp/task-work';
  const textFile=path.resolve(root,'scenes/notes.txt');
  await assert.rejects(
    resolveBlenderScenePath({root,inputPaths:['scenes/notes.txt'],scenePaths:[textFile]}),
    /Exact attached FFmpeg input path was not found/
  );
});
