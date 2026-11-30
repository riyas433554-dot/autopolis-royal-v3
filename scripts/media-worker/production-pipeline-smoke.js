import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, stat, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runGame2dPipeline, runGame3dPipeline, runVfxPipeline } from './production-pipelines.js';

const image = String(process.env.MEDIA_SANDBOX_IMAGE || 'autopolis-media-sandbox:local').trim();
const uid = typeof process.getuid === 'function' ? process.getuid() : 1000;
const gid = typeof process.getgid === 'function' ? process.getgid() : 1000;

function sandboxDocker(_job, root, out, command, timeoutMs = 900000) {
  const args = [
    'run', '--rm', '--network', 'none', '--read-only', '--memory', '3g', '--cpus', '1.5',
    '--user', uid + ':' + gid,
    '--mount', 'type=bind,src=' + root + ',dst=/work',
    '--mount', 'type=bind,src=' + out + ',dst=/out',
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=512m',
    '--tmpfs', '/home/worker:rw,noexec,nosuid,size=128m',
    '-e', 'HOME=/tmp', '-e', 'XDG_CONFIG_HOME=/tmp/config',
    '--workdir', '/work', image, ...command,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-60000); });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-60000); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error('sandbox command failed (' + code + '): ' + command[0] + '\n' + stderr + '\n' + stdout));
      resolve({ stdout, stderr });
    });
  });
}

function projectConfig(name, mainScene) {
  return 'config_version=5\n\n[application]\nconfig/name="' + name + '"\nrun/main_scene="res://' + mainScene + '"\n\n[rendering]\nrenderer/rendering_method="gl_compatibility"\nrenderer/rendering_method.mobile="gl_compatibility"\n';
}

async function write2dProject(project) {
  await mkdir(project, { recursive: true });
  await writeFile(path.join(project, 'project.godot'), projectConfig('Autopolis 2D Pipeline Smoke', 'main.tscn'));
  await writeFile(path.join(project, 'main.tscn'), [
    '[gd_scene load_steps=2 format=3]',
    '',
    '[ext_resource type="Script" path="res://main.gd" id="1"]',
    '',
    '[node name="Main" type="Node2D"]',
    'script = ExtResource("1")',
    '',
  ].join('\n'));
  await writeFile(path.join(project, 'main.gd'), [
    'extends Node2D',
    '',
    'func _ready():',
    '    var label = Label.new()',
    '    label.text = "Autopolis 2D smoke"',
    '    add_child(label)',
    '',
  ].join('\n'));
}

async function write3dProject(project) {
  await mkdir(path.join(project, 'blender'), { recursive: true });
  await mkdir(path.join(project, 'assets'), { recursive: true });
  await writeFile(path.join(project, 'project.godot'), projectConfig('Autopolis 3D Pipeline Smoke', 'main.tscn'));
  await writeFile(path.join(project, 'main.tscn'), [
    '[gd_scene load_steps=2 format=3]',
    '',
    '[ext_resource type="Script" path="res://main.gd" id="1"]',
    '',
    '[node name="Main" type="Node3D"]',
    'script = ExtResource("1")',
    '',
  ].join('\n'));
  await writeFile(path.join(project, 'main.gd'), [
    'extends Node3D',
    '',
    'func _ready():',
    '    var generated = load("res://assets/generated-assets.glb")',
    '    if generated:',
    '        add_child(generated.instantiate())',
    '',
  ].join('\n'));
  await writeFile(path.join(project, 'blender', 'create_assets.py'), [
    'import bpy',
    'bpy.ops.object.select_all(action="SELECT")',
    'bpy.ops.object.delete(use_global=False)',
    'bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0))',
    'cube = bpy.context.object',
    'cube.name = "AutopolisGeneratedCube"',
    'camera_data = bpy.data.cameras.new("SmokeCamera")',
    'camera = bpy.data.objects.new("SmokeCamera", camera_data)',
    'bpy.context.collection.objects.link(camera)',
    'camera.location = (4, -5, 3)',
    'camera.rotation_euler = (1.0, 0.0, 0.7)',
    'bpy.context.scene.camera = camera',
    'light_data = bpy.data.lights.new("SmokeLight", type="AREA")',
    'light = bpy.data.objects.new("SmokeLight", light_data)',
    'bpy.context.collection.objects.link(light)',
    'light.location = (2, -3, 5)',
    'light_data.energy = 500',
    '',
  ].join('\n'));
}

async function writeVfxProject(project) {
  await mkdir(path.join(project, 'blender'), { recursive: true });
  await writeFile(path.join(project, 'blender', 'create_scene.py'), [
    'import bpy',
    'bpy.ops.object.select_all(action="SELECT")',
    'bpy.ops.object.delete(use_global=False)',
    'bpy.ops.mesh.primitive_cube_add(size=1.5, location=(-2, 0, 0))',
    'cube = bpy.context.object',
    'cube.name = "VFXSmokeCube"',
    'cube.location = (-2, 0, 0)',
    'cube.keyframe_insert(data_path="location", frame=1)',
    'cube.location = (2, 0, 0)',
    'cube.keyframe_insert(data_path="location", frame=72)',
    'camera_data = bpy.data.cameras.new("VFXSmokeCamera")',
    'camera = bpy.data.objects.new("VFXSmokeCamera", camera_data)',
    'bpy.context.collection.objects.link(camera)',
    'camera.location = (5, -7, 4)',
    'camera.rotation_euler = (1.1, 0.0, 0.6)',
    'bpy.context.scene.camera = camera',
    'light_data = bpy.data.lights.new("VFXSmokeLight", type="AREA")',
    'light = bpy.data.objects.new("VFXSmokeLight", light_data)',
    'bpy.context.collection.objects.link(light)',
    'light.location = (2, -4, 5)',
    'light_data.energy = 700',
    '',
  ].join('\n'));
}

async function requireArtifact(filePath, label) {
  const info = await stat(filePath);
  if (!info.isFile() || info.size <= 0) throw new Error(label + ' artifact is empty');
  return info.size;
}

const temp = await mkdtemp(path.join(os.tmpdir(), 'autopolis-production-pipeline-smoke-'));
try {
  const work = path.join(temp, 'work');
  const out = path.join(temp, 'out');
  await mkdir(work, { recursive: true });
  await mkdir(out, { recursive: true });

  const game2d = path.join(work, 'game2d');
  const out2d = path.join(out, 'game2d');
  await write2dProject(game2d);
  await mkdir(out2d, { recursive: true });
  const result2d = await runGame2dPipeline({
    job: { action: 'game_2d_pipeline', project_path: 'game2d' },
    root: work, out: out2d, docker: sandboxDocker,
  });
  await requireArtifact(path.join(out2d, 'autopolis-godot-runtime.tar.gz'), '2D runtime');
  await requireArtifact(path.join(out2d, 'autopolis-game-project.tar.gz'), '2D project');
  await requireArtifact(path.join(out2d, 'game-build-receipt.json'), '2D receipt');

  const game3d = path.join(work, 'game3d');
  const out3d = path.join(out, 'game3d');
  await write3dProject(game3d);
  await mkdir(out3d, { recursive: true });
  const result3d = await runGame3dPipeline({
    job: { action: 'game_3d_pipeline', project_path: 'game3d' },
    root: work, out: out3d, docker: sandboxDocker,
  });
  await requireArtifact(path.join(game3d, 'assets', 'generated-assets.glb'), 'Blender GLB');
  await requireArtifact(path.join(out3d, 'autopolis-godot-runtime.tar.gz'), '3D runtime');
  await requireArtifact(path.join(out3d, 'autopolis-game-project.tar.gz'), '3D project');
  await requireArtifact(path.join(out3d, 'game-build-receipt.json'), '3D receipt');

  const vfx = path.join(work, 'vfx');
  const outVfx = path.join(out, 'vfx');
  await writeVfxProject(vfx);
  await mkdir(outVfx, { recursive: true });
  const resultVfx = await runVfxPipeline({
    job: { action: 'vfx_pipeline', project_path: 'vfx', request: 'simple animated CGI preview with whoosh placeholder' },
    root: work, out: outVfx, docker: sandboxDocker,
  });
  await requireArtifact(path.join(outVfx, 'vfx-review.mp4'), 'VFX review cut');
  await requireArtifact(path.join(outVfx, 'generated-sfx.wav'), 'VFX placeholder SFX');
  const qc = JSON.parse(await readFile(path.join(outVfx, 'vfx-qc.json'), 'utf8'));
  if (qc.status !== 'passed' || qc.video_codec !== 'h264' || qc.audio_codec !== 'aac') throw new Error('VFX QC receipt did not pass');

  console.log(JSON.stringify({
    result: 'PRODUCTION_PIPELINE_SMOKE_PASS',
    game2d: result2d.status,
    game3d: result3d.status,
    vfx: resultVfx.status,
    vfx_duration_seconds: qc.duration_seconds,
    vfx_resolution: qc.width + 'x' + qc.height,
  }));
} finally {
  await rm(temp, { recursive: true, force: true });
}
