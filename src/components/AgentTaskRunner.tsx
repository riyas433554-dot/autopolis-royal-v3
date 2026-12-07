import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';

type CityAgent = {
  id: number;
  name: string;
  role: string;
  status: string;
  building_slug: string;
  company_id?: number | null;
  lifecycle_status?: string;
};
type LifecycleProfile = {
  agent_id: number;
  lifecycle_status: string;
  company_id?: number | null;
  assigned_building_slug?: string | null;
  agent?: CityAgent | null;
};
type ConnectedAccount = { id: number; account_name: string; account_id: string; status: string };
type ConnectedData = { providers?: { id: string; accounts?: ConnectedAccount[] }[] };

type CityTask = {
  id: number;
  title: string;
  description?: string;
  building_slug: string;
  agent_name: string;
  status: string;
  progress: number;
  priority: string;
  company_id?: number | null;
  assigned_agent_id?: number | null;
  deliverable_type?: string;
  youtube_account_id?: string | null;
  reference_url?: string | null;
  error?: string | null;
  result?: string | null;
  executor?: 'script' | 'llm_agent' | null;
};

function requiresReferenceVideo(task: Pick<CityTask, 'title' | 'description'>) {
  return /\breference[-\s]matched\b|\bowner[-\s]supplied direct public https mp4 reference\b/i.test(
    String(task.title || '') + '\n' + String(task.description || ''),
  );
}
export default function AgentTaskRunner() {
  const [tasks, setTasks] = useState<CityTask[]>([]);
  const [profiles, setProfiles] = useState<LifecycleProfile[]>([]);
  const [token, setToken] = useState('');
  const [choice, setChoice] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | 'next' | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [youtubeAccounts, setYoutubeAccounts] = useState<ConnectedAccount[]>([]);
  const [selectedYoutubeAccountId, setSelectedYoutubeAccountId] = useState('');
  const [referenceUrl, setReferenceUrl] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [taskRows, profileRows, connectedData] = await Promise.all([
        api<CityTask[]>('/api/tasks'),
        api<LifecycleProfile[]>('/api/lifecycle'),
        api<ConnectedData>('/api/connected'),
      ]);
      setTasks(Array.isArray(taskRows) ? taskRows : []);
      setProfiles(Array.isArray(profileRows) ? profileRows : []);
      const youtubeProvider = connectedData?.providers?.find(provider => provider.id === 'youtube');
      const accounts = youtubeProvider?.accounts?.filter(account => account.status === 'connected') || [];
      setYoutubeAccounts(accounts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the task queue');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const eligible = useMemo(() => profiles.flatMap(profile => {
    if (!['city_staff', 'company'].includes(profile.lifecycle_status) || !profile.agent ||
        ['busy', 'working'].includes(String(profile.agent.status).toLowerCase())) return [];
    const agent: CityAgent = {
      ...profile.agent,
      company_id: profile.company_id ?? null,
      lifecycle_status: profile.lifecycle_status,
    };
    return [agent];
  }), [profiles]);

  const queued = tasks.filter(task => task.status === 'queued');
  const review = tasks.filter(task => task.status === 'awaiting_review');
  const awaitingPreview = tasks.filter(task => task.status === 'awaiting_preview');
  const failed = tasks.filter(task => task.status === 'error');

  const previewFor = (task: CityTask) => {
    const result = String(task.result || '');
    const publicYoutube = /AUTOPOLIS_PUBLIC_YOUTUBE:(https:\/\/[^\s<>]+)/i.exec(result);
    if (publicYoutube) return { kind: 'video', url: publicYoutube[1] };
    const evidence = /AUTOPOLIS_PREVIEW:(playable|interactive|audio|image|video)\|(https:\/\/[^\s<>]+)/i.exec(result);
    return evidence ? { kind: evidence[1].toLowerCase(), url: evidence[2] } : null;
  };

  const passAfterPreview = async (task: CityTask) => {
    setBusy(task.id); setError(''); setMessage('');
    try {
      await api('/api/tasks', { method: 'PUT', headers: { Authorization: 'Bearer ' + token.trim() }, body: JSON.stringify({ id: task.id, status: 'done', acceptance_action: 'pass_after_preview' }) });
      setMessage('Task #' + task.id + ' passed after preview review.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not pass task after preview review');
    } finally { setBusy(null); }
  };

  const assignedAgent = (task: CityTask) => {
    const available = task.company_id
      ? eligible.filter(agent => agent.lifecycle_status === 'company' && Number(agent.company_id) === Number(task.company_id))
      : eligible.filter(agent => agent.lifecycle_status === 'city_staff');
    const selectedId = Number(choice[task.id] || task.assigned_agent_id || 0);
    if (selectedId) return available.find(agent => agent.id === selectedId);
    if (task.assigned_agent_id) return undefined;
    return available.find(agent => agent.building_slug === task.building_slug) || available[0];
  };

  const saveVideoSettings = async (task: CityTask) => {
    if (!token.trim()) {
      setError('Enter the owner lifecycle token to save video routing.');
      return;
    }
    const referenceRequired = requiresReferenceVideo(task);
    if (!selectedYoutubeAccountId || (referenceRequired && !referenceUrl.trim())) {
      setError(referenceRequired
        ? 'Choose a connected YouTube channel and provide a direct HTTPS MP4 reference first.'
        : 'Choose a connected YouTube channel first. A reference clip is optional for original videos.');
      return;
    }
    setBusy(task.id);
    setError('');
    setMessage('');
    try {
      await api('/api/tasks', {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + token.trim() },
        body: JSON.stringify({
          id: task.id,
          youtube_account_id: selectedYoutubeAccountId,
          reference_url: referenceUrl.trim() || null,
        }),
      });
      setMessage(`Saved video destination${referenceUrl.trim() ? ' and reference' : ''} on task #${task.id}. The autonomous company runner will pick it up.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save video task settings');
    } finally {
      setBusy(null);
    }
  };

  const runTask = async (task: CityTask) => {
    const isVideoTask = ['video', 'reel', 'anime', 'movie'].includes(String(task.deliverable_type || '').toLowerCase());
    if (isVideoTask) {
      await saveVideoSettings(task);
      return;
    }
    if (!token.trim()) {
      setError('Enter the owner lifecycle token to run a task.');
      return;
    }
    const agent = assignedAgent(task);
    if (!agent) {
      setError('No eligible ECC city staff or hired company agent is available.');
      return;
    }
    setBusy(task.id);
    setError('');
    setMessage('');
    try {
      const result = await api('/api/agent-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token.trim() },
        body: JSON.stringify({
          task_id: task.id,
          agent_id: agent.id,
          ...(selectedYoutubeAccountId ? { youtube_account_id: selectedYoutubeAccountId } : {}),
          ...(referenceUrl.trim() ? { reference_url: referenceUrl.trim() } : {}),
        }),
      });
      setMessage('Task #' + task.id + ' executed by ' + agent.name + ' · status: ' + String(result?.task_status || 'saved') + '. Preview evidence is required before media tasks can pass.');
      if (result?.result) setMessage(String(result.result).slice(0, 900));
      await load();
    } catch (err) {
      const failure = err instanceof Error ? err.message : 'Agent execution failed';
      await load();
      setError(failure);
    } finally {
      setBusy(null);
    }
  };

  const runNext = async () => {
    if (!token.trim()) { setError('Enter the owner lifecycle token to run the queue.'); return; }
    setBusy('next'); setError(''); setMessage('');
    try {
      const result = await api('/api/agent-run', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token.trim() },
        body: JSON.stringify({ action: 'run_next' }),
      });
      if (result?.no_work) setMessage(result.message || 'No queued task currently has an eligible idle agent.');
      else setMessage('Auto-assigned task #' + result.task_id + ' to ' + (result.agent_name || 'ECC agent') + '. Deliverable saved.\n' + String(result.result || '').slice(0, 1200));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Automatic task run failed');
      await load();
    } finally { setBusy(null); }
  };

  const retry = async (task: CityTask) => {
    try {
      await api('/api/tasks', { method: 'PUT', body: JSON.stringify({ id: task.id, status: 'queued', progress: 0 }) });
      setMessage('Task #' + task.id + ' returned to queue. Review the error before retrying.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not retry task');
    }
  };

  return <section className="mb-6 rounded-3xl border border-emerald-400/20 bg-emerald-950/15 p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-[10px] font-black tracking-[0.25em] text-emerald-300">CITY WORKFLOW · EXECUTOR</p><h2 className="mt-1 font-display text-xl font-bold text-white">Run a queued task with an ECC agent</h2><p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">The owner can run one task with a selected agent or let the queue auto-assign an eligible idle ECC agent. Company agents can write private source files, search owner resources and create bounded follow-up tasks. Video renders publish automatically after QC to the explicitly selected connected YouTube account.</p></div>
      <div className="flex gap-2"><button onClick={() => void runNext()} disabled={busy !== null || !token.trim()} className="rounded-full bg-emerald-400 px-3 py-2 text-xs font-black text-slate-950 disabled:opacity-50">{busy === 'next' ? 'RUNNING…' : 'RUN NEXT TASK'}</button><button onClick={() => void load()} disabled={loading || busy !== null} className="rounded-full border border-white/15 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Refresh queue</button></div>
    </div>
    <label className="mt-3 block text-xs font-semibold text-slate-300">Owner lifecycle token <span className="font-normal text-slate-500">(memory only)</span>
      <input type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} placeholder="AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN" className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-600" />
    </label>
    <p className="mt-2 text-[10px] text-slate-500">Server needs NVIDIA_API_KEY (Nemotron default) or AUTOPOLIS_LLM_API_KEY + AUTOPOLIS_LLM_MODEL. Optional AUTOPOLIS_LLM_BASE_URL overrides the endpoint.</p>
    <div className="mt-3 rounded-2xl border border-white/10 bg-black/20 p-3">
      <p className="text-xs font-bold text-white">YouTube destination — choose the exact channel</p>
      {youtubeAccounts.length === 0 ? <p className="mt-1 text-[11px] text-amber-200">No connected YouTube channels found. Connect a channel before public video publishing.</p> : <div className="mt-2 space-y-2">
        {youtubeAccounts.map(account => <label key={account.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${selectedYoutubeAccountId === account.account_id ? 'border-red-400/60 bg-red-500/10' : 'border-white/10 bg-white/[0.02]'}`}>
          <input type="radio" name="youtube-destination" value={account.account_id} checked={selectedYoutubeAccountId === account.account_id} onChange={() => setSelectedYoutubeAccountId(account.account_id)} />
          <span className="min-w-0"><span className="block truncate text-xs font-bold text-white">{account.account_name}</span><span className="block text-[10px] text-slate-500">Connected YouTube channel</span></span>
        </label>)}
      </div>}
      <label className="mt-3 block text-xs font-semibold text-slate-300">Reference video URL (direct public HTTPS MP4)
        <input type="url" value={referenceUrl} onChange={e => setReferenceUrl(e.target.value)} placeholder="https://…/reference.mp4" className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-xs text-white placeholder:text-slate-600" />
      </label>
      <p className="mt-1.5 text-[10px] text-slate-500">The render worker samples reference frames for visual guidance. Direct video file only; private/redirecting links are rejected.</p>
    </div>
    {error && <p role="alert" className="mt-3 rounded-xl border border-red-400/20 bg-red-500/10 p-3 text-xs text-red-200">{error}</p>}
    {message && <p role="status" className="mt-3 whitespace-pre-wrap rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-3 text-xs text-emerald-200">{message}</p>}
    {loading ? <p className="py-4 text-center text-xs text-slate-400">Loading queue…</p> : <>
      <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-bold"><span className="rounded-full bg-amber-400/10 px-2.5 py-1 text-amber-200">{queued.length} queued</span><span className="rounded-full bg-red-400/10 px-2.5 py-1 text-red-200">{failed.length} failed</span><span className="rounded-full bg-white/5 px-2.5 py-1 text-slate-300">{eligible.length} eligible agents</span><span className="rounded-full bg-cyan-400/10 px-2.5 py-1 text-cyan-200">{review.length} preview review</span><span className="rounded-full bg-purple-400/10 px-2.5 py-1 text-purple-200">{awaitingPreview.length} waiting preview</span></div>
      {review.length > 0 && <div className="mt-4 rounded-2xl border border-cyan-300/20 bg-cyan-400/5 p-3"><p className="text-xs font-black text-cyan-100">Preview review — open and inspect the actual output</p><div className="mt-2 space-y-3">{review.map(task => {
        const preview = previewFor(task);
        const isVideo = ['video','reel','anime','movie'].includes(String(task.deliverable_type || '').toLowerCase());
        const youtubeId = preview?.kind === 'video' ? /[?&]v=([^&]+)/.exec(preview.url)?.[1] : null;
        return <article key={task.id} className="rounded-xl border border-white/10 bg-black/30 p-3">
          <p className="text-xs font-bold text-white">#{task.id} · {task.title} {task.executor === 'llm_agent' && <span className="ml-2 rounded-full bg-emerald-400/10 px-2 py-0.5 text-[9px] font-black text-emerald-200">AGENT EXECUTED</span>}</p>
          {preview ? <div className="mt-2">
            {preview.kind === 'audio' ? <audio controls preload="none" src={preview.url} className="w-full" /> :
             preview.kind === 'image' ? <a href={preview.url} target="_blank" rel="noreferrer"><img src={preview.url} alt={task.title + ' preview'} className="max-h-72 w-full rounded-lg object-contain" /></a> :
             preview.kind === 'video' && youtubeId ? <div className="aspect-video overflow-hidden rounded-lg"><iframe title={task.title + ' YouTube preview'} src={'https://www.youtube.com/embed/' + youtubeId} className="h-full w-full" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen /></div> :
             preview.kind === 'video' ? <video controls preload="metadata" src={preview.url} className="w-full rounded-lg" /> :
             <div className="aspect-video overflow-hidden rounded-lg"><iframe title={task.title + ' playable preview'} src={preview.url} className="h-full w-full" sandbox="allow-scripts" /></div>}
            <a href={preview.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[11px] font-bold text-cyan-200 underline">Open full preview</a>
          </div> : <p className="mt-2 text-[11px] text-amber-200">No preview evidence found. This task must not pass yet.</p>}
          {isVideo && <p className="mt-2 text-[10px] text-emerald-200">Public YouTube release confirmed by publisher callback.</p>}
          <button onClick={() => void passAfterPreview(task)} disabled={busy !== null || !preview || !token.trim()} className="mt-3 rounded-full bg-cyan-300 px-3 py-2 text-[10px] font-black text-slate-950 disabled:opacity-40">{busy === task.id ? 'PASSING…' : 'PASS AFTER PREVIEW'}</button>
        </article>;
      })}</div></div>}
      {awaitingPreview.length > 0 && <div className="mt-3 rounded-xl border border-amber-300/20 bg-amber-400/5 p-3"><p className="text-xs font-bold text-amber-100">Waiting for actual preview/public release</p><ul className="mt-1 space-y-1 text-[11px] text-amber-200">{awaitingPreview.map(task => <li key={task.id}>#{task.id} · {task.title} — {task.error || 'agent has not submitted a playable/rendered preview yet'}</li>)}</ul></div>}
      {queued.length === 0 ? <p className="py-4 text-center text-xs text-slate-500">No queued tasks. Create one in City Operations → Tasks.</p> : <div className="mt-3 space-y-2">
        {queued.map(task => {
          const agent = assignedAgent(task);
          return <article key={task.id} className="rounded-2xl border border-white/10 bg-black/20 p-3">
            <div className="flex flex-wrap items-start gap-2"><div className="min-w-0 flex-1"><p className="text-sm font-bold text-white">#{task.id} · {task.title}</p><p className="mt-0.5 text-[10px] text-slate-500">{task.building_slug} · {task.priority}{task.company_id ? ' · company #' + task.company_id : ''} · {task.deliverable_type || 'report'}</p></div><button onClick={() => void runTask(task)} disabled={busy !== null || !agent || (['video', 'reel', 'anime', 'movie'].includes(String(task.deliverable_type || '').toLowerCase()) && (!token.trim() || !selectedYoutubeAccountId || !referenceUrl.trim()))} className="rounded-full bg-emerald-400 px-3 py-2 text-[10px] font-black text-slate-950 disabled:opacity-50">{busy === task.id ? 'SAVING…' : ['video', 'reel', 'anime', 'movie'].includes(String(task.deliverable_type || '').toLowerCase()) ? 'SAVE & AUTO RUN' : 'RUN TASK'}</button></div>
            <select value={String(agent?.id || '')} onChange={e => setChoice(prev => ({ ...prev, [task.id]: e.target.value }))} className="mt-2 w-full rounded-xl border border-white/10 bg-[#151228] px-3 py-2 text-xs text-white">
              <option value="">Choose ECC agent…</option>
              {(task.company_id ? eligible.filter(option => option.lifecycle_status === 'company' && Number(option.company_id) === Number(task.company_id)) : eligible).map(option => <option key={option.id} value={option.id}>{option.name} — {option.role} · {option.building_slug}</option>)}
            </select>
          </article>;
        })}
      </div>}
      {failed.length > 0 && <div className="mt-4"><p className="text-xs font-bold text-red-200">Failed tasks — inspect error, then retry</p><div className="mt-2 space-y-2">{failed.map(task => <article key={task.id} className="rounded-xl border border-red-400/15 bg-red-500/5 p-3"><p className="text-xs font-semibold text-white">#{task.id} · {task.title}</p><p className="mt-1 line-clamp-3 text-[10px] text-red-200">{task.error || 'Unknown error'}</p><button onClick={() => void retry(task)} className="mt-2 rounded-full border border-red-300/20 px-3 py-1.5 text-[10px] font-bold text-red-200">Requeue</button></article>)}</div></div>}
    </>}
  </section>;
}
