import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideoRenderPayload, dispatchVideoRender, normalizeVideoResolution, extractVideoNarration, extractYoutubeDescription, extractYoutubeTitle, validateVideoDuration, validateRendererQcReport, isPrivateVideoTestTask, classifyVideoRenderCallback, getRenderCallbackReplayDisposition } from '../api/video-renderer.js';

test('builds a video render job from a completed task and script', () => {
  const payload = buildVideoRenderPayload({
    task: { id: 42, title: 'Create product launch reel', deliverable_type: 'reel', description: '30 sec vertical' },
    result: 'Scene 1: product reveal',
    callbackUrl: 'https://autopolis.example/api/video-render-callback',
  });
  assert.equal(payload.task_id, 42);
  assert.equal(payload.title, 'Create product launch reel');
  assert.equal(payload.deliverable_type, 'reel');
  assert.equal(payload.aspect_ratio, '9:16');
  assert.equal(payload.script, 'Scene 1: product reveal');
  assert.equal(payload.callback_url, 'https://autopolis.example/api/video-render-callback');
  assert.equal(payload.private_test, false);
});

test('rejects non-video deliverables and empty scripts', () => {
  assert.throws(() => buildVideoRenderPayload({
    task: { id: 7, title: 'Write report', deliverable_type: 'report' },
    result: 'text',
  }), /video deliverable/);
  assert.throws(() => buildVideoRenderPayload({
    task: { id: 7, title: 'Make a reel', deliverable_type: 'reel' },
    result: '  ',
  }), /script is required/);
});

test('dispatches to configured renderer with bearer auth and stable idempotency key', async () => {
  let request;
  const result = await dispatchVideoRender({
    task: { id: 42, title: 'Create product launch reel', deliverable_type: 'reel' },
    result: 'Script',
    env: { VIDEO_RENDERER_URL: 'https://renderer.example/', VIDEO_RENDERER_TOKEN: 'secret' },
    fetchImpl: async (url, options) => {
      request = { url, options };
      return new Response(JSON.stringify({ job_id: 'render-123', status: 'queued' }), {
        status: 202, headers: { 'content-type': 'application/json' },
      });
    },
  });
  assert.equal(request.url, 'https://renderer.example/v1/jobs');
  assert.equal(request.options.headers.authorization, 'Bearer secret');
  assert.match(request.options.headers['idempotency-key'], /^autopolis-task-42-[a-f0-9]{16}$/);
  assert.equal(JSON.parse(request.options.body).task_id, 42);
  assert.equal(result.job_id, 'render-123');
});

test('fails closed when renderer configuration is absent or response is not accepted', async () => {
  await assert.rejects(dispatchVideoRender({
    task: { id: 42, title: 'Reel', deliverable_type: 'reel' }, result: 'Script', env: {},
  }), /VIDEO_RENDERER_URL and VIDEO_RENDERER_TOKEN/);
  let attempts = 0;
  await assert.rejects(dispatchVideoRender({
    task: { id: 42, title: 'Reel', deliverable_type: 'reel' }, result: 'Script',
    env: { VIDEO_RENDERER_URL: 'https://renderer.example', VIDEO_RENDERER_TOKEN: 'secret' },
    sleepImpl: async () => {},
    fetchImpl: async () => {
      attempts += 1;
      return new Response(JSON.stringify({ error: 'busy' }), { status: 503 });
    },
  }), /renderer rejected job/);
  assert.equal(attempts, 3);
});

test('extracts only spoken lines from a markdown voiceover table', () => {
  const result = [
    '# Campaign',
    '## Voiceover Script (45–60 seconds)',
    '| Time | Voiceover | On-screen text |',
    '|---|---|---|',
    '| 0:00–0:05 | **Hook:** Three systems. One workflow. | Three systems |',
    '| 0:05–0:10 | Tasks move to an eligible agent. | Task routing |',
    '## Visual Plan',
    'Do not narrate this section.',
  ].join('\n');
  assert.equal(extractVideoNarration(result), 'Three systems. One workflow.\nTasks move to an eligible agent.');
});

test('preserves a plain-text script and extracts a clean YouTube description', () => {
  assert.equal(extractVideoNarration('A plain spoken script.'), 'A plain spoken script.');
  const result = '## Description\n\n```\nA concise public description.\n#Autopolis\n```\n\n## Thumbnail\nNot part of the description.';
  assert.equal(extractYoutubeDescription(result, 'fallback'), 'A concise public description.\n#Autopolis');
  assert.equal(extractYoutubeTitle('## Title\n\nRoyal V3 Launch\n\n## Description\ntext', 'fallback'), 'Royal V3 Launch');
});

test('duration QC enforces a requested 45–60 second public short', () => {
  assert.equal(validateVideoDuration('Create a 45–60 second YouTube short', { duration_seconds: 52 }), null);
  assert.match(validateVideoDuration('Create a 45–60 second YouTube short', { duration_seconds: 78 }), /45–60 seconds/);
  assert.equal(validateVideoDuration('Create a 30 second reel', { duration_seconds: 78 }), null);
});

test('render idempotency key changes when spoken script changes', async () => {
  const keys = [];
  for (const script of ['First script', 'Updated script']) {
    await dispatchVideoRender({
      task: { id: 88, title: 'Launch', deliverable_type: 'video' },
      result: script,
      env: { VIDEO_RENDERER_URL: 'https://renderer.example', VIDEO_RENDERER_TOKEN: 'secret' },
      fetchImpl: async (_url, options) => {
        keys.push(options.headers['idempotency-key']);
        return new Response(JSON.stringify({ job_id: 'job-' + keys.length, status: 'queued' }), { status: 202 });
      },
    });
  }
  assert.notEqual(keys[0], keys[1]);
});

test('extracts timed paragraph narration and skips music/end-card notes', () => {
  const result = [
    '## Voiceover Script',
    '',
    '**[0:00–0:05]**',
    'Autopolis Royal V3 is live.',
    '',
    '**[0:05–0:12]**',
    'Tasks are created in a queue.',
    '',
    '**[0:50–0:60]**',
    '[Music sting. End card.]',
    '',
    '## Visual Plan',
    'Not spoken.',
  ].join('\n');
  assert.equal(extractVideoNarration(result), 'Autopolis Royal V3 is live.\nTasks are created in a queue.');
});

test('extracts actual Autopolis deliverable voiceover and skips section labels', () => {
  const result = [
    '## [DELIVERABLE] Voiceover Script (45–60 seconds)',
    'Purpose: launch explainer.',
    '---',
    '**[0:00–0:05] Hook**',
    'Autopolis Royal V3 is live.',
    '',
    '**[0:05–0:15] Context**',
    'City tasks are created in a queue.',
    '',
    '**[0:15–0:30] Mechanism**',
    'Agents claim tasks using database leases.',
    '',
    '## [DELIVERABLE] Scene-by-Scene Visual Plan',
    'Do not narrate the visual plan.',
  ].join('\n');
  assert.equal(
    extractVideoNarration(result),
    'Autopolis Royal V3 is live.\nCity tasks are created in a queue.\nAgents claim tasks using database leases.',
  );
});

test('removes purpose copy and separators from YouTube metadata deliverables', () => {
  const result = [
    '## [DELIVERABLE] YouTube Title',
    '',
    '**Purpose:** Searchable, accurate title for the public launch video.',
    '',
    '---',
    '',
    'Autopolis Royal V3 — City Task Queue Launch Explainer',
    '',
    '## [DELIVERABLE] YouTube Description',
    '',
    '**Purpose:** Video description explaining the launch, mechanics, and publishing flow.',
    '',
    '---',
    '',
    'Autopolis Royal V3 is now live for the city.',
    '',
    '- Tasks are created in a queue.',
    '- Task claims use database leases.',
    '',
    '## [DELIVERABLE] Thumbnail Concept',
    'Not part of description.',
  ].join('\n');
  assert.equal(
    extractYoutubeTitle(result, 'fallback'),
    'Autopolis Royal V3 — City Task Queue Launch Explainer',
  );
  assert.equal(
    extractYoutubeDescription(result, 'fallback'),
    'Autopolis Royal V3 is now live for the city.\n\n- Tasks are created in a queue.\n- Task claims use database leases.',
  );
});

test('extracts actual deliverable YouTube title and description headings', () => {
  const result = [
    '## [DELIVERABLE] YouTube Title',
    'Autopolis Royal V3 — City Task Queue Launch',
    '',
    '## [DELIVERABLE] YouTube Description',
    'Autopolis Royal V3 is live.',
    'Tasks are created in a queue.',
    '',
    '## [DELIVERABLE] Thumbnail Concept',
    'Not part of description.',
  ].join('\n');
  assert.equal(extractYoutubeTitle(result, 'fallback'), 'Autopolis Royal V3 — City Task Queue Launch');
  assert.equal(extractYoutubeDescription(result, 'fallback'), 'Autopolis Royal V3 is live.\nTasks are created in a queue.');
});

test('extracts Scene time-range headers and blockquote narration', () => {
  const result = [
    '# Autopolis Royal V3 — Public YouTube Launch Short',
    '',
    '## Voiceover Script (45–60 seconds)',
    '',
    '**Scene 1 (0:00–0:08)**',
    '> Tasks are created in a queue.',
    '',
    '**Scene 2 (0:08–0:16)**',
    '> The runner selects eligible idle city staff or hired company agents.',
    '',
    '**Scene 3 (0:16–0:24)**',
    '> Task claims use database leases.',
    '',
    '---',
    '',
    '## Scene-by-Scene Visual Plan',
    'Do not narrate this section.',
  ].join('\n');
  assert.equal(
    extractVideoNarration(result),
    'Tasks are created in a queue.\nThe runner selects eligible idle city staff or hired company agents.\nTask claims use database leases.',
  );
});

test('includes selected customer resolution in render payload', () => {
  const payload = buildVideoRenderPayload({
    task: { id: 43, title: 'Cinematic short', deliverable_type: 'video', video_resolution: '1440p' },
    result: 'Narration',
  });
  assert.equal(payload.resolution, '1440p');
});

test('normalizes resolution only for video deliverables', () => {
  assert.equal(normalizeVideoResolution('reel', '1440p'), '1440p');
  assert.equal(normalizeVideoResolution('report', '1440p'), 'source');
  assert.throws(() => normalizeVideoResolution('video', '4k'), /Unsupported video resolution/);
});


test('renderer callback QC rejects a video whose narration ends materially early', () => {
  const report = {
    duration_seconds: 45,
    voice_duration_seconds: 27.83,
    width: 960,
    height: 540,
    video_codec: 'h264',
    audio_codec: 'aac',
    resolution_profile: 'source',
  };
  assert.match(validateRendererQcReport(report), /narration coverage/);
});

test('renderer callback QC requires complete stream and duration metadata', () => {
  assert.match(validateRendererQcReport({ duration_seconds: 45 }), /QC report/);
});

test('renderer callback QC accepts complete narration and stream metadata', () => {
  assert.equal(validateRendererQcReport({
    duration_seconds: 45,
    voice_duration_seconds: 43,
    width: 1920,
    height: 1080,
    video_codec: 'h264',
    audio_codec: 'aac',
    resolution_profile: 'source',
  }), null);
});


test('private QC test marker is explicit and suppresses public publishing', () => {
  const task = { id: 88, title: 'Private QC', deliverable_type: 'video', description: '[AUTOPOLIS PRIVATE QC TEST] verify 720p' };
  assert.equal(isPrivateVideoTestTask(task), true);
  assert.equal(isPrivateVideoTestTask({ description: 'ordinary customer video' }), false);
  assert.equal(isPrivateVideoTestTask({ description: '[autopolis private qc test] 720p' }), false);
  const payload = buildVideoRenderPayload({
    task, result: 'Private test narration', callbackUrl: 'https://autopolis.example/api/video-render-callback',
  });
  assert.equal(payload.private_test, true);
});


test('render idempotency key changes when requested resolution changes', async () => {
  const keys = [];
  for (const resolution of ['720p', '1080p']) {
    await dispatchVideoRender({
      task: { id: 91, title: 'Resolution QC', deliverable_type: 'video', video_resolution: resolution },
      result: 'Same narration',
      env: { VIDEO_RENDERER_URL: 'https://renderer.example', VIDEO_RENDERER_TOKEN: 'secret' },
      fetchImpl: async (_url, options) => {
        keys.push(options.headers['idempotency-key']);
        return new Response(JSON.stringify({ job_id: 'resolution-' + resolution, status: 'queued' }), { status: 202 });
      },
    });
  }
  assert.notEqual(keys[0], keys[1]);
});


test('private callback isolation requires both exact task marker and private provider', () => {
  const markedTask = { description: '[AUTOPOLIS PRIVATE QC TEST] test only' };
  const ordinaryTask = { description: 'ordinary customer video' };
  assert.deepEqual(classifyVideoRenderCallback({ task: markedTask, provider: 'private_test' }), { mode: 'private_test' });
  assert.deepEqual(classifyVideoRenderCallback({ task: ordinaryTask, provider: 'private_test' }), {
    mode: 'reject', error: 'private_test render job requires the exact private QC task marker',
  });
  assert.deepEqual(classifyVideoRenderCallback({ task: markedTask, provider: 'external' }), {
    mode: 'reject', error: 'Private QC task is missing private_test render-job provider isolation',
  });
  assert.deepEqual(classifyVideoRenderCallback({ task: { description: '[autopolis private qc test] lowercase' }, provider: 'external' }), { mode: 'public' });
});

test('callback replay disposition is idempotent for public jobs and never short-circuits private QC jobs', () => {
  assert.equal(getRenderCallbackReplayDisposition('published', 'external'), 'already_published');
  assert.equal(getRenderCallbackReplayDisposition('publishing', 'external'), 'already_processing');
  assert.equal(getRenderCallbackReplayDisposition('ready', 'external'), 'process');
  assert.equal(getRenderCallbackReplayDisposition('failed', 'external'), 'process');
  // Even a corrupted private row marked published/publishing must be revalidated
  // and handled only by the private ready-state path, never public replay.
  assert.equal(getRenderCallbackReplayDisposition('published', 'private_test'), 'process');
  assert.equal(getRenderCallbackReplayDisposition('publishing', 'private_test'), 'process');
});

test('private callback mode cannot satisfy the public publisher guard', () => {
  const privateMode = classifyVideoRenderCallback({
    task: { description: '[AUTOPOLIS PRIVATE QC TEST] no public publish' },
    provider: 'private_test',
  });
  assert.notEqual(privateMode.mode, 'public');
  assert.equal(classifyVideoRenderCallback({
    task: { description: 'normal public video' }, provider: 'external',
  }).mode, 'public');
});


test('private QC requires a valid artifact hash and byte size',()=>{const report={duration_seconds:10,voice_duration_seconds:9,width:1280,height:720,video_codec:'h264',audio_codec:'aac',resolution_profile:'720p',size_bytes:1234,artifact_sha256:'a'.repeat(64)};assert.equal(validateRendererQcReport(report,3,{requireArtifactHash:true}),null);assert.match(validateRendererQcReport({...report,artifact_sha256:'bad'},3,{requireArtifactHash:true}),/invalid artifact_sha256/);assert.match(validateRendererQcReport({...report,artifact_sha256:undefined},3,{requireArtifactHash:true}),/valid artifact_sha256/);assert.match(validateRendererQcReport({...report,size_bytes:0},3,{requireArtifactHash:true}),/positive size_bytes/);});

test('render idempotency key changes when production profile changes', async () => {
  const keys = [];
  const fetchImpl = async (_url, options) => {
    keys.push(options.headers['idempotency-key']);
    return { ok: true, status: 200, json: async () => ({ job_id: 'profile-job-' + keys.length, provider: 'test' }) };
  };
  const task = { id: 42, title: 'A video', description: 'A short video', deliverable_type: 'video' };
  const result = '### Voiceover Script\n00:00 - 00:05 A spoken line.';
  await dispatchVideoRender({ task, result, profile: 'documentary', env: { VIDEO_RENDERER_URL: 'https://renderer.example.test', VIDEO_RENDERER_TOKEN: 'token' }, fetchImpl });
  await dispatchVideoRender({ task, result, profile: 'agent-vlog', env: { VIDEO_RENDERER_URL: 'https://renderer.example.test', VIDEO_RENDERER_TOKEN: 'token' }, fetchImpl });
  assert.notEqual(keys[0], keys[1]);
});

test('production profiles select vertical or landscape renderer aspect ratio', () => {
  const vertical = buildVideoRenderPayload({
    task: { id: 43, title: 'Anime short', deliverable_type: 'anime', description: 'Vertical 9:16 anime reel' },
    result: 'Anime narration script',
    profile: 'anime-short-vertical',
  });
  const landscape = buildVideoRenderPayload({
    task: { id: 44, title: '3D educational lesson', deliverable_type: 'video', description: 'Long-form 3D lesson' },
    result: 'Educational narration script',
    profile: 'educational-3d',
  });
  assert.equal(vertical.aspect_ratio, '9:16');
  assert.equal(landscape.aspect_ratio, '16:9');
});

test('renderer QC checks vertical aspect ratio for vertical production profiles', () => {
  const report = {
    duration_seconds: 10,
    voice_duration_seconds: 9,
    width: 720,
    height: 1280,
    video_codec: 'h264',
    audio_codec: 'aac',
    resolution_profile: '720p',
    deliverable_type: 'anime',
    profile: 'anime-short-vertical',
    aspect_ratio: '9:16',
  };
  assert.equal(validateRendererQcReport(report, 3), null);
  assert.match(validateRendererQcReport({ ...report, width: 1280, height: 720 }, 3), /requires at least 720x1280/);
});

test('retries transient renderer gateway failure with the same idempotency key', async () => {
  const requests=[];
  const delays=[];
  const result=await dispatchVideoRender({
    task:{id:107,title:'Reference-style original short',deliverable_type:'video'},
    result:'Original cinematic narration',
    env:{VIDEO_RENDERER_URL:'https://renderer.example',VIDEO_RENDERER_TOKEN:'secret'},
    sleepImpl:async ms=>{delays.push(ms);},
    fetchImpl:async (_url,options)=>{
      requests.push(options.headers['idempotency-key']);
      if(requests.length===1) return new Response(JSON.stringify({detail:'renderer waking'}),{status:502});
      return new Response(JSON.stringify({job_id:'render-retry-107',status:'queued'}),{status:202});
    },
  });
  assert.equal(result.job_id,'render-retry-107');
  assert.equal(requests.length,2);
  assert.equal(requests[0],requests[1]);
  assert.deepEqual(delays,[1500]);
});

test('render idempotency key changes when title or profile changes', async () => {
  const keys=[];
  for (const variant of [
    {title:'Original title',profile:'cinematic'},
    {title:'Updated title',profile:'cinematic'},
    {title:'Original title',profile:'gaming'},
  ]) {
    await dispatchVideoRender({
      task:{id:109,title:variant.title,deliverable_type:'video'},
      result:'Same script',
      profile:variant.profile,
      env:{VIDEO_RENDERER_URL:'https://renderer.example',VIDEO_RENDERER_TOKEN:'secret'},
      sleepImpl:async()=>{},
      fetchImpl:async (_url,options)=>{
        keys.push(options.headers['idempotency-key']);
        return new Response(JSON.stringify({job_id:'job-'+keys.length,status:'queued'}),{status:202});
      },
    });
  }
  assert.notEqual(keys[0],keys[1]);
  assert.notEqual(keys[0],keys[2]);
});
