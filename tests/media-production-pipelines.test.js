import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ensureLinuxExportPreset, runGame2dPipeline, runGame3dPipeline, runVfxPipeline } from '../scripts/media-worker/production-pipelines.js';

test('adds a Linux/X11 preset without deleting existing presets and is idempotent', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'autopolis-export-preset-'));
  try {
    const existing = '[preset.0]\nname="Windows Desktop"\nplatform="Windows Desktop"\n';
    await writeFile(path.join(root, 'export_presets.cfg'), existing);
    assert.equal(await ensureLinuxExportPreset(root), 'Linux/X11');
    const first = await readFile(path.join(root, 'export_presets.cfg'), 'utf8');
    assert.match(first, /Windows Desktop/);
    assert.match(first, /name="Linux\/X11"/);
    assert.match(first, /platform="Linux"/);
    assert.equal(await ensureLinuxExportPreset(root), 'Linux/X11');
    const second = await readFile(path.join(root, 'export_presets.cfg'), 'utf8');
    assert.equal((second.match(/name="Linux\/X11"/g) || []).length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('3D pipeline exports Blender GLB into the Godot project, tests and packages a runnable preview', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'autopolis-game-pipeline-'));
  const work = path.join(root, 'work');
  const out = path.join(root, 'out');
  const project = path.join(work, 'game');
  try {
    await mkdir(path.join(project, 'assets'), { recursive: true });
    await mkdir(out, { recursive: true });
    await writeFile(path.join(project, 'project.godot'), 'config_version=5\n');
    await writeFile(path.join(project, 'assets', 'create_assets.py'), 'import bpy\n');
    await writeFile(path.join(project, 'main.tscn'), '[gd_scene]\n');
    const calls = [];
    const docker = async (_job, _root, outputDir, args) => {
      calls.push(args);
      if (args[0] === 'blender') await writeFile(path.join(outputDir, 'generated-assets.glb'), Buffer.from('GLB-test'));
      if (args[0] === 'godot' && args.includes('--export-pack')) await writeFile(path.join(outputDir, 'autopolis-game.pck'), Buffer.from('pack-test'));
      if (args[0] === 'bash') {
        await writeFile(path.join(outputDir, 'autopolis-godot-runtime.tar.xz'), Buffer.from('runtime-archive'));
        await writeFile(path.join(outputDir, 'autopolis-game-project.tar.gz'), Buffer.from('project-archive'));
      }
      return { stdout: 'ok', stderr: '' };
    };
    const result = await runGame3dPipeline({
      job: { action: 'game_3d_pipeline', project_path: 'game' },
      root: work,
      out,
      docker,
    });
    assert.equal(result.status, 'succeeded');
    assert.equal(result.export_preset, 'Linux/X11');
    assert.deepEqual(calls.map(args => args[0]), ['blender', 'godot', 'godot', 'godot', 'bash']);
    assert.ok(calls[0].includes('/work/game/blender/create_assets.py'));
    assert.ok(calls[3].includes('--export-pack'));
    assert.equal((await readFile(path.join(project, 'assets', 'generated-assets.glb'))).toString(), 'GLB-test');
    assert.equal(result.generated_asset.path, 'assets/generated-assets.glb');
    assert.equal((await readFile(path.join(out, 'autopolis-godot-runtime.tar.xz'))).toString(), 'runtime-archive');
    assert.equal((await readFile(path.join(out, 'autopolis-game-project.tar.gz'))).toString(), 'project-archive');
    assert.ok((await stat(path.join(out, 'game-build-receipt.json'))).size > 0);
    await assert.rejects(() => stat(path.join(out, 'autopolis-game.pck')), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('VFX pipeline renders a Blender scene, muxes procedural SFX and requires video/audio QC', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'autopolis-vfx-pipeline-'));
  const work = path.join(root, 'work');
  const out = path.join(root, 'out');
  const project = path.join(work, 'vfx');
  try {
    await mkdir(path.join(project, 'blender'), { recursive: true });
    await mkdir(out, { recursive: true });
    await writeFile(path.join(project, 'blender', 'create_scene.py'), 'import bpy\n');
    const calls = [];
    const docker = async (_job, _root, outputDir, args) => {
      calls.push(args);
      if (args[0] === 'blender') {
        await mkdir(path.join(outputDir, 'frames'), { recursive: true });
        await writeFile(path.join(outputDir, 'frames', 'frame_0001.png'), Buffer.from('png'));
        await writeFile(path.join(outputDir, 'frames', 'frame_0002.png'), Buffer.from('png'));
      }
      if (args[0] === 'ffmpeg') await writeFile(path.join(outputDir, 'vfx-review.mp4'), Buffer.from('mp4'));
      if (args[0] === 'ffprobe') return { stdout: JSON.stringify({
        format: { duration: '3.0' },
        streams: [
          { codec_type: 'video', codec_name: 'h264', width: 1280, height: 720 },
          { codec_type: 'audio', codec_name: 'aac' },
        ],
      }), stderr: '' };
      return { stdout: 'ok', stderr: '' };
    };
    const result = await runVfxPipeline({ job: { action: 'vfx_pipeline', project_path: 'vfx', request: 'whoosh transition SFX' }, root: work, out, docker });
    assert.equal(result.status, 'succeeded');
    assert.equal(result.preview_duration_seconds, 3);
    assert.equal(result.sfx.profile, 'whoosh');
    assert.deepEqual(calls.map(args => args[0]), ['blender', 'ffmpeg', 'ffprobe']);
    assert.ok(calls[0].includes('/work/vfx/blender/create_scene.py'));
    assert.equal((await readFile(path.join(out, 'vfx-review.mp4'))).toString(), 'mp4');
    assert.ok((await stat(path.join(out, 'generated-sfx.wav'))).size > 44);
    assert.ok((await stat(path.join(out, 'vfx-qc.json'))).size > 0);
    await assert.rejects(() => stat(path.join(out, 'frames')), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('2D game pipeline imports, headless-tests, pack-validates and packages a runnable Linux preview', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'autopolis-2d-game-pipeline-'));
  const work = path.join(root, 'work');
  const out = path.join(root, 'out');
  const project = path.join(work, 'game2d');
  try {
    await mkdir(project, { recursive: true });
    await mkdir(out, { recursive: true });
    await writeFile(path.join(project, 'project.godot'), 'config_version=5\n');
    await writeFile(path.join(project, 'main.tscn'), '[gd_scene]\n');
    const calls = [];
    const docker = async (_job, _root, outputDir, args) => {
      calls.push(args);
      if (args[0] === 'godot' && args.includes('--export-pack')) await writeFile(path.join(outputDir, 'autopolis-game.pck'), Buffer.from('pack-test'));
      if (args[0] === 'bash') {
        await writeFile(path.join(outputDir, 'autopolis-godot-runtime.tar.xz'), Buffer.from('runtime-archive'));
        await writeFile(path.join(outputDir, 'autopolis-game-project.tar.gz'), Buffer.from('project-archive'));
      }
      return { stdout: 'ok', stderr: '' };
    };
    const result = await runGame2dPipeline({ job: { action: 'game_2d_pipeline', project_path: 'game2d' }, root: work, out, docker });
    assert.equal(result.status, 'succeeded');
    assert.deepEqual(calls.map(args => args[0]), ['godot', 'godot', 'godot', 'bash']);
    assert.equal(result.export_preset, 'Linux/X11');
    assert.equal(result.runtime_bundle.path, 'autopolis-godot-runtime.tar.xz');
    assert.equal((await readFile(path.join(out, 'autopolis-game-project.tar.gz'))).toString(), 'project-archive');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
