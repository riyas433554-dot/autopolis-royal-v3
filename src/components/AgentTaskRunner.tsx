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
};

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
  const failed = tasks.filter(task => task.status === 'error');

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
    if (!selectedYoutubeAccountId || !referenceUrl.trim()) {
      setError('Choose a connected YouTube channel and provide a direct HTTPS MP4 reference first.');
      return;
    }
    setBusy(task.id);
    setError('');
    setMessage('');
    try {
      await api('/api/tasks', {
        method: 'PUT',
        body: JSON.stringify({
          id: task.id,
          youtube_account_id: selectedYoutubeAccountId,
          reference_url: referenceUrl.trim(),
        }),
      });
      setMessage(`Saved video destination and reference on task #${task.id}. The autonomous company runner will pick it up.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save video task settings');
    } finally {
      setBusy(null);
    }
  };

  const runTask = async (task: CityTask) => {
    if (!token.trim()) {
      setError('Enter the owner lifecycle token to run a task.');
      return;
    }
    const isVideoTask = ['video', 'reel', 'anime', 'movie'].includes(String(task.deliverable_type || '').toLowerCase());
    if (isVideoTask && !selectedYoutubeAccountId) {
      setError('Select the connected YouTube channel for this video task.');
      return;
    }
    if (isVideoTask && !referenceUrl.trim()) {
      setError('Add a direct public HTTPS MP4 reference URL for this video task.');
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
      if (isVideoTask) await api('/api/tasks', { method: 'PUT', body: JSON.stringify({ id: task.id, youtube_account_id: selectedYoutubeAccountId, reference_url: referenceUrl.trim() }) });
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
      setMessage('Task #' + task.id + ' completed by ' + agent.name + '. Result saved to the task record.');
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
      if (selectedYoutubeAccountId && referenceUrl.trim()) {
        await Promise.all(queued.filter(task => ['video', 'reel', 'anime', 'movie'].includes(String(task.deliverable_type || '').toLowerCase())).map(task => api('/api/tasks', { method: 'PUT', body: JSON.stringify({ id: task.id, youtube_account_id: selectedYoutubeAccountId, reference_url: referenceUrl.trim() }) })));
      }
      const result = await api('/api/agent-run', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token.trim() },
        body: JSON.stringify({
          action: 'run_next',
          ...(selectedYoutubeAccountId ? { youtube_account_id: selectedYoutubeAccountId } : {}),
          ...(referenceUrl.trim() ? { reference_url: referenceUrl.trim() } : {}),
        }),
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
      <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-bold"><span className="rounded-full bg-amber-400/10 px-2.5 py-1 text-amber-200">{queued.length} queued</span><span className="rounded-full bg-red-400/10 px-2.5 py-1 text-red-200">{failed.length} failed</span><span className="rounded-full bg-white/5 px-2.5 py-1 text-slate-300">{eligible.length} eligible agents</span></div>
      {queued.length === 0 ? <p className="py-4 text-center text-xs text-slate-500">No queued tasks. Create one in City Operations → Tasks.</p> : <div className="mt-3 space-y-2">
        {queued.map(task => {
          const agent = assignedAgent(task);
          return <article key={task.id} className="rounded-2xl border border-white/10 bg-black/20 p-3">
            <div className="flex flex-wrap items-start gap-2"><div className="min-w-0 flex-1"><p className="text-sm font-bold text-white">#{task.id} · {task.title}</p><p className="mt-0.5 text-[10px] text-slate-500">{task.building_slug} · {task.priority}{task.company_id ? ' · company #' + task.company_id : ''} · {task.deliverable_type || 'report'}</p></div><button onClick={() => void runTask(task)} disabled={busy !== null || !agent} className="rounded-full bg-emerald-400 px-3 py-2 text-[10px] font-black text-slate-950 disabled:opacity-50">{busy === task.id ? 'RUNNING…' : 'RUN TASK'}</button></div>
            {['video', 'reel', 'anime', 'movie'].includes(String(task.deliverable_type || '').toLowerCase()) && <button onClick={() => void saveVideoSettings(task)} disabled={busy !== null || !selectedYoutubeAccountId || !referenceUrl.trim()} className="mt-2 w-full rounded-full border border-emerald-300/30 bg-emerald-400/10 px-3 py-2 text-[10px] font-black text-emerald-200 disabled:opacity-40">{busy === task.id ? 'SAVING…' : 'SAVE FOR AUTONOMOUS COMPANY RUN'}</button>}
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
