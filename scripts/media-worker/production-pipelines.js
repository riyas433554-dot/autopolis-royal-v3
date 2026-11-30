import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_PRIVATE_ARTIFACT_BYTES = 50 * 1024 * 1024;

function safeRelative(value) {
  const normalized = String(value || '').replaceAll('\\', '/');
  const segments = normalized.split('/');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized) ||
      segments.some(segment => !segment || segment === '.' || segment === '..' || segment.startsWith('.'))) {
    throw new Error('Unsafe production project path');
  }
  return segments.join('/');
}

export async function ensureLinuxExportPreset(projectDirectory) {
  const filePath = path.join(projectDirectory, 'export_presets.cfg');
  let content = await readFile(filePath, 'utf8').catch(error => {
    if (error?.code === 'ENOENT') return '';
    throw error;
  });
  const presetBlocks = [...content.matchAll(/\[preset\.(\d+)\]\s*\n([\s\S]*?)(?=\n\[preset\.|$)/g)];
  const linuxPreset = presetBlocks.find(([, , body]) =>
    /^name="Linux\/X11"$/m.test(body) && /^platform="Linux"$/m.test(body));
  if (linuxPreset) return 'Linux/X11';

  const indices = presetBlocks.map(([, index]) => Number(index)).filter(Number.isInteger);
  const nextIndex = indices.length ? Math.max(...indices) + 1 : 0;
  const preset = [
    '',
    '[preset.' + nextIndex + ']',
    'name="Linux/X11"',
    'platform="Linux"',
    'runnable=true',
    'dedicated_server=false',
    'custom_features=""',
    'export_filter="all_resources"',
    'include_filter=""',
    'exclude_filter=""',
    'export_path="build/autopolis-game.x86_64"',
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    'encrypt_pck=false',
    'encrypt_directory=false',
    '',
    '[preset.' + nextIndex + '.options]',
    'custom_template/debug=""',
    'custom_template/release=""',
    'debug/export_console_wrapper=true',
    'binary_format/architecture="x86_64"',
    '',
  ].join('\n');
  await writeFile(filePath, content.trimEnd() + preset, 'utf8');
  return 'Linux/X11';
}

function projectDirectoryFor(job, root) {
  const projectPath = safeRelative(job?.project_path);
  const workspace = path.resolve(root);
  const project = path.resolve(workspace, projectPath);
  if (!project.startsWith(workspace + path.sep)) throw new Error('Project path escaped media workspace');
  return { project, projectPath };
}

function findBlenderSource(project) {
  const candidates = [
    'blender/scene.blend',
    'assets/scene.blend',
    'blender/create_scene.py',
    'assets/create_scene.py',
    'blender/create_assets.py',
    'assets/create_assets.py',
  ];
  for (const relative of candidates) {
    const fullPath = path.resolve(project, relative);
    if (!fullPath.startsWith(project + path.sep)) continue;
    return { relative, fullPath, kind: relative.endsWith('.blend') ? 'blend' : 'script' };
  }
  throw new Error('Production pipeline requires a Blender scene (.blend) or create_scene.py/create_assets.py under blender/ or assets/');
}

export async function runGame3dPipeline({ job, root, out, docker }) {
  if (typeof docker !== 'function') throw new TypeError('A sandbox docker adapter is required');
  const { project, projectPath } = projectDirectoryFor(job, root);
  const projectConfig = await stat(path.join(project, 'project.godot')).catch(() => null);
  if (!projectConfig?.isFile()) throw new Error('3D game pipeline requires project.godot');
  const source = findBlenderSource(project);
  const sourceInContainer = '/work/' + path.posix.join(projectPath, source.relative);
  const exportExpression = "import bpy; bpy.ops.export_scene.gltf(filepath='/out/generated-assets.glb', export_format='GLB')";
  const blenderArgs = source.kind === 'blend'
    ? ['blender', '--background', sourceInContainer, '--python-expr', exportExpression]
    : ['blender', '--background', '--python', sourceInContainer, '--python-expr', exportExpression];

  const blender = await docker(job, root, out, blenderArgs, 900000);
  const generatedAsset = path.join(out, 'generated-assets.glb');
  const assetInfo = await stat(generatedAsset).catch(() => null);
  if (!assetInfo?.isFile() || assetInfo.size <= 0) throw new Error('Blender did not produce generated-assets.glb');
  if (assetInfo.size > MAX_PRIVATE_ARTIFACT_BYTES) throw new Error('Generated GLB exceeds 50 MB artifact limit');
  const projectAsset = path.join(project, 'assets', 'generated-assets.glb');
  await mkdir(path.dirname(projectAsset), { recursive: true });
  await copyFile(generatedAsset, projectAsset);

  const godotPath = '/work/' + projectPath;
  const imported = await docker(job, root, out, ['godot', '--headless', '--path', godotPath, '--editor', '--quit']);
  const tested = await docker(job, root, out, ['godot', '--headless', '--path', godotPath, '--quit-after', '120']);
  const exportPreset = await ensureLinuxExportPreset(project);
  const buildPath = path.join(out, 'autopolis-game.x86_64');
  const exported = await docker(job, root, out, [
    'bash', '-lc', 'mkdir -p "$HOME/.local/share/godot/export_templates/4.4.1.stable" && cp -a /usr/local/share/godot/export_templates/4.4.1.stable/. "$HOME/.local/share/godot/export_templates/4.4.1.stable/" && exec godot --headless --path "$1" --export-release "$2" "$3"',
    'bash', godotPath, exportPreset, '/out/autopolis-game.x86_64',
  ], 900000);
  const buildInfo = await stat(buildPath).catch(() => null);
  if (!buildInfo?.isFile() || buildInfo.size <= 0) throw new Error('Godot export did not produce a playable Linux build');
  if (buildInfo.size > MAX_PRIVATE_ARTIFACT_BYTES) throw new Error('Godot build exceeds 50 MB artifact limit');
  return {
    status: 'succeeded',
    message: 'Blender GLB was copied into the Godot project; Godot import, headless launch and Linux export completed.',
    export_preset: exportPreset,
    generated_asset: { path: 'assets/generated-assets.glb', size_bytes: assetInfo.size },
    build: { path: 'autopolis-game.x86_64', size_bytes: buildInfo.size },
    logs: [blender, imported, tested, exported].map(item => String(item.stdout || '') + String(item.stderr || '')).join('\\n').slice(-60000),
  };
}

async function packageGameRuntime({ job, root, out, docker, project, projectPath, exportPreset, packInfo, logs }) {
  const godotPath = '/work/' + projectPath;
  const packageScript = [
    'set -eu',
    'mkdir -p /out/runtime',
    'cp /opt/godot/Godot_v4.4.1-stable_linux.x86_64 /out/runtime/Godot_v4.4.1-stable_linux.x86_64',
    'chmod 755 /out/runtime/Godot_v4.4.1-stable_linux.x86_64',
    'tar -czf /out/autopolis-godot-runtime.tar.gz -C /out/runtime Godot_v4.4.1-stable_linux.x86_64',
    'tar --exclude=.godot -czf /out/autopolis-game-project.tar.gz -C "$1" .',
    'rm -rf /out/runtime',
  ].join('\n');
  const packaged = await docker(job, root, out, [
    'bash', '-lc', packageScript, 'bash', godotPath,
  ], 900000);
  const runtimePath = path.join(out, 'autopolis-godot-runtime.tar.gz');
  const projectBundlePath = path.join(out, 'autopolis-game-project.tar.gz');
  const runtimeInfo = await stat(runtimePath).catch(() => null);
  const projectInfo = await stat(projectBundlePath).catch(() => null);
  if (!runtimeInfo?.isFile() || runtimeInfo.size <= 0) throw new Error('Godot runtime archive was not produced');
  if (!projectInfo?.isFile() || projectInfo.size <= 0) throw new Error('Godot project archive was not produced');
  if (runtimeInfo.size > MAX_PRIVATE_ARTIFACT_BYTES || projectInfo.size > MAX_PRIVATE_ARTIFACT_BYTES) {
    throw new Error('Playable game preview bundle exceeds the 50 MB per-artifact limit');
  }
  const launcher = [
    '#!/usr/bin/env sh',
    'set -eu',
    'ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
    'exec "$ROOT/Godot_v4.4.1-stable_linux.x86_64" --path "$ROOT/game"',
    '',
  ].join('\n');
  const readme = [
    'AUTOPOLIS PLAYABLE LINUX PREVIEW BUNDLE',
    '',
    '1. Extract autopolis-godot-runtime.tar.gz into a folder.',
    '2. Create a game/ folder in that same folder.',
    '3. Extract autopolis-game-project.tar.gz into game/.',
    '4. Run: chmod +x run-game.sh && ./run-game.sh',
    '',
    'This bundle runs the project with the Godot 4.4.1 editor/runtime binary.',
    'It is a playable preview bundle, not a stripped standalone store release.',
    '',
  ].join('\n');
  await writeFile(path.join(out, 'run-game.sh'), launcher, { mode: 0o755 });
  await writeFile(path.join(out, 'README.txt'), readme, 'utf8');
  const receipt = {
    status: 'passed',
    pipeline: 'godot-playable-linux-preview',
    engine_version: '4.4.1-stable',
    export_preset: exportPreset,
    pack_validation: { passed: true, size_bytes: packInfo.size },
    runtime_bundle: { path: 'autopolis-godot-runtime.tar.gz', size_bytes: runtimeInfo.size },
    project_bundle: { path: 'autopolis-game-project.tar.gz', size_bytes: projectInfo.size },
    launch_script: 'run-game.sh',
    standalone_export: false,
    note: 'Runnable preview bundle using the Godot editor/runtime binary; not a stripped standalone commercial release.',
  };
  await writeFile(path.join(out, 'game-build-receipt.json'), JSON.stringify(receipt, null, 2));
  return {
    status: 'succeeded',
    message: 'Godot import, headless launch and PCK validation passed; a runnable Linux preview bundle was packaged.',
    export_preset: exportPreset,
    pack_validation: receipt.pack_validation,
    runtime_bundle: receipt.runtime_bundle,
    project_bundle: receipt.project_bundle,
    launch_script: receipt.launch_script,
    receipt: 'game-build-receipt.json',
    logs: [...logs, packaged].map(item => String(item.stdout || '') + String(item.stderr || '')).join('\n').slice(-60000),
  };
}

async function runGodotPreviewPipeline({ job, root, out, docker, project, projectPath, initialLogs = [] }) {
  const godotPath = '/work/' + projectPath;
  const imported = await docker(job, root, out, ['godot', '--headless', '--path', godotPath, '--editor', '--quit']);
  const tested = await docker(job, root, out, ['godot', '--headless', '--path', godotPath, '--quit-after', '120']);
  const exportPreset = await ensureLinuxExportPreset(project);
  const packPath = path.join(out, 'autopolis-game.pck');
  const packed = await docker(job, root, out, [
    'godot', '--headless', '--path', godotPath, '--export-pack', exportPreset, '/out/autopolis-game.pck',
  ], 900000);
  const packInfo = await stat(packPath).catch(() => null);
  if (!packInfo?.isFile() || packInfo.size <= 0) throw new Error('Godot export-pack did not produce a project PCK');
  if (packInfo.size > MAX_PRIVATE_ARTIFACT_BYTES) throw new Error('Godot PCK exceeds 50 MB private artifact limit');
  await rm(packPath, { force: true });
  return packageGameRuntime({
    job, root, out, docker, project, projectPath, exportPreset, packInfo,
    logs: [...initialLogs, imported, tested, packed],
  });
}

export async function runGame2dPipeline({ job, root, out, docker }) {
  if (typeof docker !== 'function') throw new TypeError('A sandbox docker adapter is required');
  const { project, projectPath } = projectDirectoryFor(job, root);
  const projectConfig = await stat(path.join(project, 'project.godot')).catch(() => null);
  if (!projectConfig?.isFile()) throw new Error('2D game pipeline requires project.godot');
  return runGodotPreviewPipeline({ job, root, out, docker, project, projectPath });
}

export async function runGame3dPipeline({ job, root, out, docker }) {
  if (typeof docker !== 'function') throw new TypeError('A sandbox docker adapter is required');
  const { project, projectPath } = projectDirectoryFor(job, root);
  const projectConfig = await stat(path.join(project, 'project.godot')).catch(() => null);
  if (!projectConfig?.isFile()) throw new Error('3D game pipeline requires project.godot');
  const source = findBlenderSource(project);
  const sourceInContainer = '/work/' + path.posix.join(projectPath, source.relative);
  const exportExpression = "import bpy; bpy.ops.export_scene.gltf(filepath='/out/generated-assets.glb', export_format='GLB')";
  const blenderArgs = source.kind === 'blend'
    ? ['blender', '--background', sourceInContainer, '--python-expr', exportExpression]
    : ['blender', '--background', '--python', sourceInContainer, '--python-expr', exportExpression];

  const blender = await docker(job, root, out, blenderArgs, 900000);
  const generatedAsset = path.join(out, 'generated-assets.glb');
  const assetInfo = await stat(generatedAsset).catch(() => null);
  if (!assetInfo?.isFile() || assetInfo.size <= 0) throw new Error('Blender did not produce generated-assets.glb');
  if (assetInfo.size > MAX_PRIVATE_ARTIFACT_BYTES) throw new Error('Generated GLB exceeds 50 MB artifact limit');
  const projectAsset = path.join(project, 'assets', 'generated-assets.glb');
  await mkdir(path.dirname(projectAsset), { recursive: true });
  await copyFile(generatedAsset, projectAsset);
  await rm(generatedAsset, { force: true });

  const result = await runGodotPreviewPipeline({
    job, root, out, docker, project, projectPath, initialLogs: [blender],
  });
  return {
    ...result,
    generated_asset: { path: 'assets/generated-assets.glb', size_bytes: assetInfo.size },
  };
}

export async function writeProceduralSfx(outputDirectory, durationSeconds = 0.8, frequency = 660) {
  const sampleRate = 44100;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 10 ||
      !Number.isFinite(frequency) || frequency < 40 || frequency > 12000) {
    throw new Error('SFX duration/frequency is outside the safe procedural range');
  }
  const frames = Math.floor(sampleRate * durationSeconds);
  const dataBytes = frames * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const fade = Math.min(1, i / (sampleRate * 0.02)) * Math.max(0, 1 - i / frames);
    buffer.writeInt16LE(Math.round(9000 * fade * Math.sin(2 * Math.PI * frequency * i / sampleRate)), 44 + i * 2);
  }
  await mkdir(outputDirectory, { recursive: true });
  const filePath = path.join(outputDirectory, 'generated-sfx.wav');
  await writeFile(filePath, buffer);
  return { path: 'generated-sfx.wav', size_bytes: buffer.length, duration_seconds: frames / sampleRate, type: 'procedural-tone-placeholder' };
}

export async function runVfxPipeline({ job, root, out, docker }) {
  if (typeof docker !== 'function') throw new TypeError('A sandbox docker adapter is required');
  const { project, projectPath } = projectDirectoryFor(job, root);
  const source = findBlenderSource(project);
  const sourceInContainer = '/work/' + path.posix.join(projectPath, source.relative);
  const framesDirectory = path.join(out, 'frames');
  await mkdir(framesDirectory, { recursive: true });
  const setupExpression = "import bpy; s=bpy.context.scene; s.render.filepath='/out/frames/frame_'; s.render.image_settings.file_format='PNG'; s.render.resolution_x=1280; s.render.resolution_y=720; s.render.resolution_percentage=100; s.render.fps=24; s.frame_start=1; s.frame_end=72";
  const blenderArgs = source.kind === 'blend'
    ? ['blender', '--background', sourceInContainer, '--python-expr', setupExpression, '--render-anim']
    : ['blender', '--background', '--python', sourceInContainer, '--python-expr', setupExpression, '--render-anim'];
  const blender = await docker(job, root, out, blenderArgs, 900000);
  const frames = (await readdir(framesDirectory)).filter(name => /^frame_\d{4}\.png$/i.test(name)).sort();
  if (!frames.length) throw new Error('Blender did not render any animation frames');
  const sfx = await writeProceduralSfx(out, 3, 660);
  const ffmpeg = await docker(job, root, out, [
    'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y',
    '-framerate', '24', '-start_number', '1', '-i', '/out/frames/frame_%04d.png',
    '-i', '/out/generated-sfx.wav', '-t', '3',
    '-vf', 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,drawbox=x=24:y=24:w=240:h=64:color=white@0.12:t=fill',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-shortest', '/out/vfx-review.mp4',
  ], 900000);
  const probe = await docker(job, root, out, [
    'ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height',
    '-of', 'json', '/out/vfx-review.mp4',
  ]);
  let metadata;
  try { metadata = JSON.parse(probe.stdout); } catch { throw new Error('FFprobe did not return valid QC JSON'); }
  const streams = Array.isArray(metadata.streams) ? metadata.streams : [];
  const video = streams.find(stream => stream.codec_type === 'video');
  const audio = streams.find(stream => stream.codec_type === 'audio');
  const duration = Number(metadata.format?.duration);
  if (!video || !audio || video.codec_name !== 'h264' || audio.codec_name !== 'aac' ||
      Number(video.width) !== 1280 || Number(video.height) !== 720 ||
      !Number.isFinite(duration) || duration < 2.5 || duration > 3.2) {
    throw new Error('VFX QC failed: expected 3-second 1280x720 H.264 video with AAC audio; got ' + JSON.stringify(metadata).slice(0, 800));
  }
  const qc = {
    status: 'passed',
    preview_only: true,
    duration_seconds: duration,
    width: Number(video.width),
    height: Number(video.height),
    video_codec: video.codec_name,
    audio_codec: audio.codec_name,
    frame_count_rendered: frames.length,
    sfx_type: sfx.type,
    note: 'Procedural tone is a placeholder SFX; this is a 3-second review cut, not a finished long-form production.',
  };
  await writeFile(path.join(out, 'vfx-qc.json'), JSON.stringify(qc, null, 2));
  await rm(framesDirectory, { recursive: true, force: true });
  return {
    status: 'succeeded',
    message: 'Blender animation frames were composited and muxed with procedural placeholder SFX; ffprobe QC passed.',
    preview_duration_seconds: duration,
    video: { path: 'vfx-review.mp4', width: 1280, height: 720, codec: 'h264' },
    sfx,
    qc,
    logs: [blender, ffmpeg, probe].map(item => String(item.stdout || '') + String(item.stderr || '')).join('\\n').slice(-60000),
  };
}
