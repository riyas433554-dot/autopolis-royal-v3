import { useCallback, useEffect, useState } from 'react';
import { ClipboardCheck, RefreshCw, ShieldCheck, AlertTriangle, CheckCircle2, Building2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

type FleetCompany = {
  company_id: number;
  included: boolean;
  target_agents: number;
  target_production: number;
  target_specialists: number;
  review_status: string;
  review: Record<string, unknown>;
  reviewed_at: string | null;
  active_members: number;
  tasks: { total: number; done: number; errors: number };
  company?: { id: number; name: string; building_slug: string; industry: string };
};

type Draft = {
  gap_summary: string;
  remediation: string;
  reviewer: string;
  evidence_refs: string;
  checks: [boolean, boolean, boolean, boolean];
};

const EMPTY_DRAFT: Draft = {
  gap_summary: '',
  remediation: '',
  reviewer: '',
  evidence_refs: '',
  checks: [false, false, false, false],
};

const CHECKS = [
  'Required tools and execution paths verified',
  'Company launch backlog and role coverage complete',
  'Acceptance tests executed and passed',
  'Existing deliverables and handoffs independently verified',
];

function statusStyle(status: string) {
  if (status === 'ready') return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200';
  if (status === 'reviewed_with_gaps') return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
  return 'border-white/10 bg-white/5 text-slate-300';
}

export default function CompanyFleetReviewPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState<FleetCompany[]>([]);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (showLoading = false) => {
    if (showLoading) {
      setLoading(true);
      setError('');
    }
    try {
      const data = await api('/api/company-fleet-review');
      const canonical = (data as FleetCompany[]).filter(row => row.included).sort((a, b) => a.company_id - b.company_id);
      setRows(canonical);
      setDrafts(current => {
        const nextDrafts = { ...current };
        for (const row of canonical) {
          if (!nextDrafts[row.company_id]) {
            const saved = row.review || {};
            nextDrafts[row.company_id] = {
              ...EMPTY_DRAFT,
              gap_summary: String(saved.gap_summary || ''),
              remediation: Array.isArray(saved.remediation) ? saved.remediation.join('\n') : '',
              reviewer: user?.email || '',
              evidence_refs: Array.isArray(saved.evidence_refs) ? saved.evidence_refs.join('\n') : '',
            };
          }
        }
        return nextDrafts;
      });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load company review roster. Sign in with the owner account and retry.');
    } finally {
      setLoading(false);
    }
  }, [user?.email]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- updates below occur only after the async API promise resolves.
  useEffect(() => {
    let cancelled = false;
    api('/api/company-fleet-review').then(data => {
      if (cancelled) return;
      const canonical = (data as FleetCompany[]).filter(row => row.included).sort((a, b) => a.company_id - b.company_id);
      setRows(canonical);
      setDrafts(current => {
        const nextDrafts = { ...current };
        for (const row of canonical) {
          if (!nextDrafts[row.company_id]) {
            const saved = row.review || {};
            nextDrafts[row.company_id] = {
              ...EMPTY_DRAFT,
              gap_summary: String(saved.gap_summary || ''),
              remediation: Array.isArray(saved.remediation) ? saved.remediation.join('\n') : '',
              reviewer: user?.email || '',
              evidence_refs: Array.isArray(saved.evidence_refs) ? saved.evidence_refs.join('\n') : '',
            };
          }
        }
        return nextDrafts;
      });
    }).catch((e: unknown) => {
      if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load company review roster. Sign in with the owner account and retry.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [user?.email]);

  const patch = (id: number, changes: Partial<Draft>) => {
    setDrafts(current => ({ ...current, [id]: { ...(current[id] || EMPTY_DRAFT), ...changes } }));
  };

  const submit = async (row: FleetCompany, status: 'ready' | 'reviewed_with_gaps') => {
    const draft = drafts[row.company_id] || EMPTY_DRAFT;
    setSavingId(row.company_id);
    setError('');
    setNotice('');
    try {
      let review: Record<string, unknown>;
      if (status === 'ready') {
        const evidence_refs = draft.evidence_refs.split('\n').map(value => value.trim()).filter(Boolean);
        if (!draft.reviewer.trim() || evidence_refs.length === 0 || !draft.checks.every(Boolean)) {
          throw new Error('Before marking ready, confirm all four checks, add reviewer identity and provide evidence references.');
        }
        review = {
          tools_verified: draft.checks[0],
          launch_backlog_complete: draft.checks[1],
          acceptance_tests_passed: draft.checks[2],
          deliverables_verified: draft.checks[3],
          reviewer: draft.reviewer.trim(),
          evidence_refs,
        };
      } else {
        const remediation = draft.remediation.split('\n').map(value => value.trim()).filter(Boolean);
        if (!draft.gap_summary.trim() || remediation.length === 0) {
          throw new Error('Add a concise gap summary and at least one remediation action.');
        }
        review = { gap_summary: draft.gap_summary.trim(), remediation };
      }
      await api('/api/company-fleet-review', {
        method: 'POST',
        body: JSON.stringify({ action: 'review_company', company_id: row.company_id, review_status: status, review }),
      });
      setNotice(status === 'ready'
        ? row.company?.name + ' marked ready. Hiring can proceed only for Academy-qualified candidates.'
        : row.company?.name + ' gap review saved; hiring remains blocked until remediation is verified.');
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Review could not be saved.');
    } finally {
      setSavingId(null);
    }
  };

  const readyCount = rows.filter(row => row.review_status === 'ready').length;
  const gapsCount = rows.filter(row => row.review_status !== 'ready').length;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-black tracking-[0.2em] text-amber-300"><ClipboardCheck size={15} /> OWNER OPERATIONS</p>
          <h1 className="mt-2 font-display text-2xl font-black text-white sm:text-3xl">Company Readiness Review</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-400">Review the canonical 37 companies, record gaps, and verify evidence before opening hiring. A saved review does not automatically hire or activate agents.</p>
        </div>
        <button onClick={() => void load(true)} disabled={loading} className="flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh</button>
      </div>

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4"><p className="text-xs text-slate-400">Canonical companies</p><p className="mt-1 text-2xl font-black text-white">{rows.length}/37</p></div>
        <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4"><p className="text-xs text-emerald-200">Ready with evidence</p><p className="mt-1 text-2xl font-black text-white">{readyCount}</p></div>
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4"><p className="text-xs text-amber-200">Still blocked</p><p className="mt-1 text-2xl font-black text-white">{gapsCount}</p></div>
      </div>

      {notice && <p className="mb-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">{notice}</p>}
      {error && <p className="mb-4 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-100">{error}</p>}
      {loading && rows.length === 0 ? <p className="py-10 text-center text-sm text-slate-400">Loading company review roster…</p> : (
        <div className="grid gap-4 xl:grid-cols-2">
          {rows.map(row => {
            const draft = drafts[row.company_id] || EMPTY_DRAFT;
            const name = row.company?.name || 'Company #' + row.company_id;
            return (
              <section key={row.company_id} className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-300"><Building2 size={18} /></span>
                    <div className="min-w-0"><h2 className="font-display text-base font-bold text-white">{row.company_id}. {name}</h2><p className="text-xs text-slate-400">{row.company?.industry || 'Company'} · 10 production + 30 specialist seats</p></div>
                  </div>
                  <span className={`rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-wide ${statusStyle(row.review_status)}`}>{row.review_status.replaceAll('_', ' ')}</span>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-black/20 p-2.5"><p className="text-[10px] text-slate-500">Active agents</p><p className="text-sm font-bold text-white">{row.active_members}/40</p></div>
                  <div className="rounded-xl bg-black/20 p-2.5"><p className="text-[10px] text-slate-500">Tasks</p><p className="text-sm font-bold text-white">{row.tasks.total} · {row.tasks.done} done</p></div>
                  <div className="rounded-xl bg-black/20 p-2.5"><p className="text-[10px] text-slate-500">Errors</p><p className="text-sm font-bold text-white">{row.tasks.errors}</p></div>
                </div>

                <label className="mt-4 block text-xs font-bold text-slate-300">Gap summary
                  <textarea value={draft.gap_summary} onChange={e => patch(row.company_id, { gap_summary: e.target.value })} rows={2} maxLength={2000} placeholder="What is missing or not yet verified?" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
                </label>
                <label className="mt-3 block text-xs font-bold text-slate-300">Remediation actions (one per line)
                  <textarea value={draft.remediation} onChange={e => patch(row.company_id, { remediation: e.target.value })} rows={3} placeholder="Build/test workspace; validate deliverables; add QA evidence…" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
                </label>
                <button onClick={() => submit(row, 'reviewed_with_gaps')} disabled={savingId === row.company_id} className="mt-3 flex items-center gap-2 rounded-full border border-amber-500/25 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-100 disabled:opacity-50"><AlertTriangle size={13} /> Save gaps / keep hiring blocked</button>

                <div className="mt-5 border-t border-white/10 pt-4">
                  <p className="flex items-center gap-2 text-xs font-black text-emerald-200"><ShieldCheck size={14} /> READY GATE — ALL CHECKS + EVIDENCE</p>
                  <div className="mt-2 space-y-2">
                    {CHECKS.map((label, index) => <label key={label} className="flex items-start gap-2 text-xs text-slate-300"><input type="checkbox" checked={draft.checks[index]} onChange={e => patch(row.company_id, { checks: draft.checks.map((value, i) => i === index ? e.target.checked : value) as Draft['checks'] })} className="mt-0.5 accent-emerald-400" /><span>{label}</span></label>)}
                  </div>
                  <label className="mt-3 block text-xs font-bold text-slate-300">Reviewer
                    <input value={draft.reviewer} onChange={e => patch(row.company_id, { reviewer: e.target.value })} placeholder="Owner / independent reviewer" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none" />
                  </label>
                  <label className="mt-3 block text-xs font-bold text-slate-300">Evidence references (one per line)
                    <textarea value={draft.evidence_refs} onChange={e => patch(row.company_id, { evidence_refs: e.target.value })} rows={2} placeholder="CI run URL, artifact URL, build/test report…" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none" />
                  </label>
                  <button onClick={() => submit(row, 'ready')} disabled={savingId === row.company_id} className="mt-3 flex items-center gap-2 rounded-full bg-emerald-400 px-4 py-2 text-xs font-black text-slate-950 disabled:opacity-50"><CheckCircle2 size={13} /> Mark ready after verification</button>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
