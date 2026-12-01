export function createTaskRunner({
  baseUrl,
  token,
  fetchImpl = fetch,
  intervalMs = 15000,
  concurrency = 2,
  logger = console,
  supabaseClient = null,
  now = Date.now,
  staleRenderAgeMs = 5 * 60 * 1000,
  staleRenderRetryIntervalMs = 60 * 1000,
  rendererBaseUrl = process.env.VIDEO_RENDERER_URL || '',
  rendererKeepAliveIntervalMs = 60 * 1000,
}) {
  if (!baseUrl) throw new Error('Task runner baseUrl is required');
  if (!token) throw new Error('Task runner owner token is required');
  const workerCount = Math.max(1, Math.min(4, Math.floor(Number(concurrency) || 1)));

  let stopped = false;
  let activeTicks = 0;
  let loopPromise = null;
  let lastStaleRenderRetryAt = 0;
  let lastRendererKeepAliveAt = 0;
  let staleRenderRetryPromise = null;
  const controllers = new Set();
  const sleepers = new Map();

  async function retryStaleVideoRenders() {
    if (stopped || staleRenderRetryPromise) return staleRenderRetryPromise;
    const nowMs = now();
    if (nowMs - lastStaleRenderRetryAt < staleRenderRetryIntervalMs) return;
    lastStaleRenderRetryAt = nowMs;

    staleRenderRetryPromise = (async () => {
      try {
        let client = supabaseClient;
        if (!client) {
          if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
          const module = await import('./api/db-client.js');
          client = module.default;
        }
        const { data: pending, error } = await client.from('video_render_jobs')
          .select('task_id,submitted_at')
          .eq('status', 'submitted')
          .limit(10);
        if (error) throw error;

        if ((pending || []).length && rendererBaseUrl &&
            nowMs - lastRendererKeepAliveAt >= rendererKeepAliveIntervalMs) {
          lastRendererKeepAliveAt = nowMs;
          try {
            const health = await fetchImpl(new URL('/health', rendererBaseUrl), {
              method: 'GET',
              headers: { authorization: 'Bearer ' + token },
              signal: AbortSignal.timeout(15 * 1000),
            });
            if (!health.ok) throw new Error('HTTP ' + health.status);
            logger.info('[Autopolis render keepalive] worker awake for ' + pending.length + ' submitted job(s)');
          } catch (error) {
            logger.warn('[Autopolis render keepalive] failed:', String(error?.message || error));
          }
        }

        const cutoffMs = nowMs - staleRenderAgeMs;
        const stale = (pending || []).filter(row => {
          const submittedMs = Date.parse(row.submitted_at);
          return Number.isFinite(submittedMs) && submittedMs <= cutoffMs;
        }).slice(0, 5);
        for (const row of stale) {
          try {
            const response = await fetchImpl(new URL('/api/video-render-retry', baseUrl), {
              method: 'POST',
              headers: {
                authorization: 'Bearer ' + token,
                'content-type': 'application/json',
              },
              body: JSON.stringify({ task_id: row.task_id }),
              signal: AbortSignal.timeout(60 * 1000),
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
              throw new Error('HTTP ' + response.status + (body?.error ? ': ' + body.error : ''));
            }
            logger.warn('[Autopolis render retry] resubmitted stale task #' + row.task_id +
              (body?.status ? ' · ' + body.status : ''));
          } catch (error) {
            logger.error('[Autopolis render retry] task #' + row.task_id + ' failed:',
              String(error?.message || error));
          }
        }
      } catch (error) {
        logger.error('[Autopolis render retry] scan failed:', String(error?.message || error));
      }
    })().finally(() => {
      staleRenderRetryPromise = null;
    });
    return staleRenderRetryPromise;
  }

  async function tick() {
    if (stopped) return { status: 'stopped' };
    if (activeTicks >= workerCount) return { status: 'busy' };
    activeTicks += 1;
    if (supabaseClient || (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)) {
      await retryStaleVideoRenders();
    }
    const controller = new AbortController();
    controllers.add(controller);
    try {
      const response = await fetchImpl(new URL('/api/agent-run', baseUrl), {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ action: 'run_next' }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60 * 1000)]),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const detail = body?.error || body?.message;
        throw new Error('Agent runner returned HTTP ' + response.status + (detail ? ': ' + detail : ''));
      }
      if (body?.task_id) {
        logger.info('[Autopolis task runner] completed task #' + body.task_id +
          (body.video_render?.status ? ' · video render: ' + body.video_render.status : ''));
      }
      return body;
    } catch (error) {
      logger.error('[Autopolis task runner] tick failed:', String(error?.message || error));
      return { error: String(error?.message || error) };
    } finally {
      controllers.delete(controller);
      activeTicks -= 1;
    }
  }

  function sleep() {
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        sleepers.delete(timer);
        resolve();
      }, intervalMs);
      sleepers.set(timer, resolve);
    });
  }

  function start() {
    if (loopPromise) return loopPromise;
    stopped = false;
    loopPromise = Promise.all(Array.from({ length: workerCount }, async () => {
      while (!stopped) {
        await tick();
        if (stopped) break;
        await sleep();
      }
    }));
    return loopPromise;
  }

  function stop() {
    stopped = true;
    for (const controller of controllers) controller.abort();
    for (const [timer, resolve] of sleepers) {
      clearTimeout(timer);
      resolve();
    }
    sleepers.clear();
  }

  return { tick, start, stop };
}
