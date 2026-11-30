import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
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
    'blender/create_assets.py',
    'assets/create_assets.py',
  ];
  for (const relative of candidates) {
    const fullPath = path.resolve(project, relative);
    if (!fullPath.startsWith(project + path.sep)) continue;
    return { relative, fullPath, kind: relative.endsWith('.blend') ? 'blend' : 'script' };
  }
  throw new Error('3D game requires blender/scene.blend or blender/create_assets.py (assets/ equivalents are also accepted)');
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
