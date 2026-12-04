import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { buildInitialEccRoster } from '../../api/ecc-roster.js';

const ECC_REPO = 'affaan-m/ECC';
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the disposable replay database');

function psql(args, options = {}) {
  return execFileSync('psql', [databaseUrl, '-X', '-v', 'ON_ERROR_STOP=1', ...args], {
    encoding: 'utf8',
    stdio: options.stdio || 'pipe'
  }).trim();
}

function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) throw new Error('ECC agent file has no frontmatter');
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    fields[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return fields;
}

function extractAgentFiles(tarball, expectedPaths) {
  const tar = gunzipSync(tarball);
  const expected = new Set(expectedPaths);
  const found = new Map();
  let offset = 0;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const name = header.subarray(0, 100).toString('utf8').split(String.fromCharCode(0))[0];
    const prefix = header.subarray(345, 500).toString('utf8').split(String.fromCharCode(0))[0];
    const path = prefix ? prefix + '/' + name : name;
    const sizeText = header.subarray(124, 136).toString('utf8').split(String.fromCharCode(0))[0].trim();
    const size = Number.parseInt(sizeText || '0', 8);
    if (!Number.isFinite(size) || size < 0) throw new Error('Invalid ECC archive entry size');
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) throw new Error('Truncated ECC source archive');
    for (const expectedPath of expected) {
      if (path.endsWith('/' + expectedPath)) {
        found.set(expectedPath, tar.subarray(dataStart, dataEnd).toString('utf8'));
      }
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }

  if (found.size !== expected.size) {
    throw new Error('Pinned ECC archive missing ' + (expected.size - found.size) + ' expected agent files');
  }
  return found;
}

function displayName(key) {
  return key.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function safeString(value, fallback = '') {
  return typeof value === 'string' ? value.trim() || fallback : fallback;
}

const manifest = JSON.parse(await readFile(new URL('../../data/ecc-agent-manifest.json', import.meta.url), 'utf8'));
if (manifest.source_repository !== ECC_REPO || !Array.isArray(manifest.agents) || manifest.agents.length !== 72) {
  throw new Error('Pinned ECC manifest failed validation');
}

const buildingJson = psql(['-At', '-c',
  "SELECT coalesce(json_agg(json_build_object('slug', slug) ORDER BY slug), '[]'::json) FROM public.buildings"
]);
const buildingRows = JSON.parse(buildingJson);
const assignments = buildInitialEccRoster(manifest.agents, buildingRows);

const archiveResponse = await fetch(
  'https://codeload.github.com/' + ECC_REPO + '/tar.gz/' + manifest.source_ref,
  { signal: AbortSignal.timeout(25000) }
);
if (!archiveResponse.ok) throw new Error('Pinned ECC archive fetch failed (' + archiveResponse.status + ')');
const sourceFiles = extractAgentFiles(Buffer.from(await archiveResponse.arrayBuffer()), manifest.agents.map(entry => entry.path));

const payload = assignments.map((assignment, index) => {
  const entry = manifest.agents[index];
  const meta = parseFrontmatter(sourceFiles.get(entry.path));
  return {
    source_agent_key: entry.key,
    source_path: entry.path,
    source_blob_sha: entry.blob_sha,
    name: safeString(meta.name, displayName(entry.key)),
    role: safeString(meta.description, displayName(entry.key)),
    department: 'ECC',
    source_description: safeString(meta.description),
    source_tools: safeString(meta.tools),
    source_model: safeString(meta.model),
    lifecycle_status: assignment.lifecycle_status,
    assigned_building_slug: assignment.assigned_building_slug,
    assignment_duty: assignment.assignment_duty
  };
});

const payloadJson = JSON.stringify(payload);
const tag = '$ecc_payload$';
if (payloadJson.includes(tag)) throw new Error('ECC payload collides with SQL dollar-quote tag');
const sqlPath = '/tmp/autopolis-ecc-import-replay.sql';
await writeFile(sqlPath, `SELECT public.import_ecc_agent_definitions(${tag}${payloadJson}${tag}::jsonb);\n`, 'utf8');
const resultText = psql(['-At', '-f', sqlPath]);
const resultLine = resultText.split(/\r?\n/).filter(Boolean).at(-1);
const result = JSON.parse(resultLine);
if (result.created !== 72 || result.updated !== 0 ||
    result.academy_assignments !== 35 || result.city_staff_assignments !== 37) {
  throw new Error('ECC import result mismatch: ' + JSON.stringify(result));
}
process.stdout.write('ECC import replay PASS: ' + JSON.stringify(result) + '\n');
