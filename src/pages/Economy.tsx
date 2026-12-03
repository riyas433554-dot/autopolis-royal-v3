import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Briefcase, Inbox, LibraryBig, Trophy, Rocket, PiggyBank, Star, Eye, Heart, Coins, Zap, Plus, Trash2, Send, Crown, Medal, Building2, RotateCcw, CheckCircle2 } from 'lucide-react';
import { api, timeAgo, type Building, type Agent } from '../lib/api';
import { mergeBuildings } from '../lib/cityConfig';
import { useAuth } from '../contexts/AuthContext';
import supabase from '../lib/supabase';
import { Spinner, ErrorBox, Empty, PageHead, Avatar, Badge, SetupRequired, isSetupError } from '../components/ui';

interface Company { id: number; name: string; building_slug: string; industry: string; balance_coins: number; daily_token_budget: number; tokens_used_today: number; color: string; }
interface Member { id: number; company_id: number; agent_id: number | null; agent_name: string; is_active: boolean; }
interface Output { id: number; title: string; type: string; company_id: number; agent_name: string; building_slug: string; status: string; views: number; likes: number; tokens_used: number; earning_coins: number; content?: string | null; deliverable_type?: string; task_id?: number | null; created_at?: string; }
interface Review { id: number; output_id: number; reviewer_name: string; stars: number; comment: string; created_at?: string; }
interface Award { id: number; title: string; recipient: string; category: string; prize_coins: number; output_id: number; created_at?: string; }
interface Txn { id: number; company_id: number; type: string; amount: number; note: string; created_at?: string; }
interface InboxItem { id: number; source: string; title: string; detail: string; company_id: number | null; building_slug: string; agent_name: string; status: string; created_at?: string; }
interface Resource { id: number; title: string; url: string; type: string; tags: string; category?: string; subcategory?: string | null; description?: string | null; attribution?: string | null; license?: string | null; reference_kind?: string; version_label?: string | null; reference_status?: string; added_by: string; created_at?: string; storage_path?: string | null; file_name?: string | null; mime_type?: string | null; size_bytes?: number | null; file_url?: string | null; }

const fmt = (n: number) => n.toLocaleString('en-GB');
const TYPE_ICON: Record<string, string> = { report: '📄', design: '🎨', video: '🎬', code: '💻', article: '✍️', research: '🔬', product: '📦', game: '🎮', documentary: '🎥', anime: '🌸' };
const REFERENCE_CATEGORY_OPTIONS = [
  ['film-cinema', 'Film & Cinema'], ['game-development', 'Game Development'],
  ['ai-ml', 'AI & Machine Learning'], ['assistant-agents', 'Assistants & Agents'],
  ['vfx-cgi', 'VFX & CGI'], ['3d-blender', '3D & Blender'],
  ['audio-sfx-voice', 'Audio, SFX & Voice'], ['learning-research', 'Learning & Research'],
  ['software-engineering', 'Software Engineering'], ['systems-devops', 'Systems & DevOps'],
  ['design-ui-ux', 'Design & UI/UX'], ['animation', 'Animation & Motion'],
  ['writing-story', 'Writing & Story'], ['business-company', 'Business & Company'],
  ['security', 'Security & Privacy'], ['data-analytics', 'Data & Analytics'],
  ['general', 'General Reference'],
] as const;
const REFERENCE_KIND_OPTIONS = ['website', 'documentation', 'tutorial', 'course', 'research-paper', 'benchmark', 'dataset', 'model', 'prompt', 'workflow', 'template', 'source-code', 'project-file', 'image', 'video', 'audio', '3d-asset', 'texture', 'font', 'plugin', 'api', 'other'];
const EMPTY_REFERENCE_FORM = { title: '', url: '', type: 'reference', category: 'general', subcategory: '', reference_kind: 'website', description: '', attribution: '', license: '', version_label: '', tags: '' };
const remaining = (c: Company) => Math.max(0, c.daily_token_budget - c.tokens_used_today);
const errorMessage = (error: unknown): string => error instanceof Error ? error.message : typeof error === 'string' ? error : 'Request failed';
const avgStars = (reviews: Review[], outputId: number) => { const r = reviews.filter(x => x.output_id === outputId); return r.length ? r.reduce((s, x) => s + x.stars, 0) / r.length : 0; };
const Stars = ({ value, size = 13 }: { value: number; size?: number }) => (<span className="flex items-center gap-0.5">{[1, 2, 3, 4, 5].map(i => <Star key={i} size={size} className={i <= Math.round(value) ? 'text-amber-400' : 'text-slate-600'} fill={i <= Math.round(value) ? 'currentColor' : 'none'} />)}</span>);
const FlowBar = ({ step }: { step: number }) => { const steps = ['Dispatch Inbox', 'Company Task', 'Resource Library', 'Review ★', 'Awards', 'Publishing', 'Treasury']; return (<div className="mb-4 flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{steps.map((s, i) => <span key={s} className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[10px] font-black ${i === step ? 'bg-amber-400 text-slate-950' : i < step ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/5 text-slate-400'}`}>{i < step ? '✓' : i + 1} {s}{i < steps.length - 1 && <span className="ml-1 text-slate-500">→</span>}</span>)}</div>); };

/* ---------------- COMPANIES ---------------- */
export function CompaniesPage() {
  const [companies, setCompanies] = useState<Company[]>([]); const [members, setMembers] = useState<Member[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]); const [buildings, setBuildings] = useState<Building[]>([]); const [outputs, setOutputs] = useState<Output[]>([]);
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const [form, setForm] = useState({ name: '', industry: '', building_slug: 'commerce-exchange', daily_token_budget: 50000 });
  const [pick, setPick] = useState<Record<number, string>>({}); const [saving, setSaving] = useState(false);
  const load = async () => { setLoading(true); setErr(''); try { const [c, m, a, b, o] = await Promise.all([api('/api/companies'), api('/api/members'), api('/api/agents'), api('/api/buildings'), api('/api/outputs')]); setCompanies(c); setMembers(m); setAgents(a); setBuildings(mergeBuildings(b) as Building[]); setOutputs(o); } catch (e: unknown) { setErr(errorMessage(e)); } finally { setLoading(false); } };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- load() updates state after asynchronous API responses.
  useEffect(() => { void load(); }, []);
  const bName = (s: string) => buildings.find(b => b.slug === s)?.name || s;
  const create = async (e: React.FormEvent) => { e.preventDefault(); if (!form.name.trim()) { setNote('Company name is required.'); return; } setSaving(true); setNote(''); try { await api('/api/companies', { method: 'POST', body: JSON.stringify(form) }); setNote('Company founded with a 500 Royal Coin grant — and announced on Autopolis Social (#CityEvents).'); setForm({ name: '', industry: '', building_slug: 'commerce-exchange', daily_token_budget: 50000 }); load(); } catch (e2: unknown) { setNote(errorMessage(e2)); } finally { setSaving(false); } };
  const addMember = async (c: Company) => { const name = pick[c.id]; if (!name) { setNote('Pick an agent first.'); return; } const ag = agents.find(a => a.name === name); try { await api('/api/members', { method: 'POST', body: JSON.stringify({ company_id: c.id, agent_id: ag?.id, agent_name: name }) }); setNote(`${name} joined ${c.name} — a “new hire” post was auto-published to Autopolis Social.`); load(); } catch (e: unknown) { setNote(errorMessage(e)); } };
  const toggle = async (m: Member) => { try { await api('/api/members', { method: 'PUT', body: JSON.stringify({ id: m.id, is_active: !m.is_active }) }); load(); } catch (e: unknown) { setNote('⚠ ' + errorMessage(e)); } };
  const remove = async (m: Member) => { try { await api('/api/members', { method: 'DELETE', body: JSON.stringify({ id: m.id }) }); load(); } catch (e: unknown) { setNote(errorMessage(e)); } };
  const resetTokens = async (c: Company) => { try { await api('/api/companies', { method: 'PUT', body: JSON.stringify({ id: c.id, action: 'reset_tokens' }) }); setNote(`New day started for ${c.name}: token usage reset to 0 (demo day-rollover).`); load(); } catch (e: unknown) { setNote(errorMessage(e)); } };
  const borrowTokens = async (c: Company) => { try { await api('/api/companies', { method: 'PUT', body: JSON.stringify({ id: c.id, action: 'borrow_tokens', amount: 10000 }) }); setNote(`🏦 Token Bank lent 10,000 extra tokens to ${c.name} for today (simulated lending from the 30-crore city reserve).`); load(); } catch (e: unknown) { setNote('⚠ ' + errorMessage(e)); } };
  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <PageHead title="City Companies" sub="Companies live inside city buildings, hire agents (max 2 ACTIVE at a time — enforced by the API), spend a daily token budget to produce outputs, and earn Royal Coins into the Treasury. Coins & tokens are a simulated in-city economy — not real money." badge="live" />
      <FlowBar step={1} />
      {note && <p className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">{note}</p>}
      <form onSubmit={create} className="mb-5 rounded-3xl border border-amber-500/20 bg-white/[0.03] p-4">
        <p className="flex items-center gap-2 text-sm font-bold text-white"><Briefcase size={16} className="text-amber-400" /> Found a new company <span className="text-xs font-normal text-slate-500">(500 Royal Coin grant · announced on Social)</span></p>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Company name *" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
          <input value={form.industry} onChange={e => setForm({ ...form, industry: e.target.value })} placeholder="Industry (e.g. Media, Research)" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
          <select value={form.building_slug} onChange={e => setForm({ ...form, building_slug: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white">{buildings.map(b => <option key={b.slug} value={b.slug}>HQ: {b.name}</option>)}</select>
          <label className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300"><Zap size={13} className="text-amber-400" /> Daily tokens <input type="number" min={1000} step={1000} value={form.daily_token_budget} onChange={e => setForm({ ...form, daily_token_budget: Number(e.target.value) })} className="w-full bg-transparent text-sm font-bold text-white focus:outline-none" /></label>
        </div>
        <button disabled={saving} className="mt-3 rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 px-5 py-2.5 text-xs font-black text-slate-950 disabled:opacity-50">{saving ? 'FOUNDING…' : 'FOUND COMPANY'}</button>
      </form>
      {loading ? <Spinner label="Loading companies…" /> : err ? (isSetupError(err) ? <SetupRequired onRetry={load} /> : <ErrorBox message={err} onRetry={load} />) : companies.length === 0 ? <Empty>No companies yet — found the first one above.</Empty> : (
        <div className="grid gap-4 lg:grid-cols-2">{companies.map((c, ci) => { const ms = members.filter(m => m.company_id === c.id); const act = ms.filter(m => m.is_active); const outs = outputs.filter(o => o.company_id === c.id); const pct = Math.min(100, (c.tokens_used_today / Math.max(1, c.daily_token_budget)) * 100); const available = agents.filter(a => !ms.some(m => m.agent_name === a.name)); return (
          <motion.div key={c.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: ci * 0.05 }} className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-start gap-3"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-xl" style={{ background: c.color + '2e', border: `1px solid ${c.color}66` }}>🏢</span><div className="min-w-0 flex-1"><h3 className="font-display text-lg font-bold leading-tight text-white">{c.name}</h3><p className="text-[11px] text-slate-400">{c.industry} · HQ <Link to={'/building/' + c.building_slug} className="text-amber-300 underline">{bName(c.building_slug)}</Link></p></div><span className="flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-black text-amber-300"><Coins size={13} />{fmt(c.balance_coins)}</span></div>
            <div className="mt-3"><p className="flex justify-between text-[11px] text-slate-400"><span className="flex items-center gap-1"><Zap size={11} className="text-amber-400" /> Token budget today</span><span><b className="text-white">{fmt(remaining(c))}</b> remaining · {fmt(c.tokens_used_today)} used / {fmt(c.daily_token_budget)}</span></p><div className="mt-1 h-2 overflow-hidden rounded-full bg-white/10"><div className={`h-full rounded-full ${pct > 85 ? 'bg-red-400' : pct > 55 ? 'bg-amber-400' : 'bg-emerald-400'}`} style={{ width: pct + '%' }} /></div></div>
            <p className="mt-2 text-[11px] text-slate-400">📦 {outs.length} outputs · ✅ {outs.filter(o => o.status === 'published').length} published · 🪙 {fmt(outs.reduce((s, o) => s + o.earning_coins, 0))} coins earned from publishing</p>
            <div className="mt-3 rounded-2xl bg-black/25 p-3">
              <p className="flex items-center justify-between text-[11px] font-black tracking-widest text-slate-300"><span>AGENTS — ACTIVE SLOTS</span><span className={act.length >= 2 ? 'text-red-300' : 'text-emerald-300'}>{act.length}/2 ACTIVE (city max)</span></p>
              {ms.length === 0 && <p className="mt-2 text-xs text-slate-500">No agents on the roster yet — hire below.</p>}
              <div className="mt-2 space-y-1.5">{ms.map(m => { const ag = agents.find(a => a.name === m.agent_name); return (<div key={m.id} className="flex items-center gap-2 rounded-xl bg-white/[0.03] px-2.5 py-2"><Avatar name={m.agent_name} color={ag?.avatar_color || c.color} size={28} /><span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold text-white">{m.agent_name}</span><span className="block text-[10px] text-slate-500">{ag ? ag.role + ' · ' + bName(ag.building_slug) : 'agent'} · <span className="text-violet-300">simulated worker</span></span></span><button onClick={() => toggle(m)} className={`shrink-0 rounded-full px-3 py-1.5 text-[10px] font-black ${m.is_active ? 'bg-emerald-500/25 text-emerald-200' : 'bg-white/10 text-slate-200'}`}>{m.is_active ? '● ACTIVE — tap to pause' : 'Activate'}</button><button onClick={() => remove(m)} className="shrink-0 rounded-full bg-white/5 p-1.5 text-slate-400 hover:text-red-300" aria-label={'Remove ' + m.agent_name}><Trash2 size={12} /></button></div>); })}</div>
              <div className="mt-2.5 flex gap-2"><select value={pick[c.id] || ''} onChange={e => setPick({ ...pick, [c.id]: e.target.value })} className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#151228] px-2.5 py-2 text-xs text-white"><option value="">Hire an agent…</option>{available.map(a => <option key={a.id} value={a.name}>{a.name} — {a.role}</option>)}</select><button onClick={() => addMember(c)} className="flex shrink-0 items-center gap-1 rounded-xl bg-amber-400 px-3 py-2 text-[11px] font-black text-slate-950"><Plus size={12} /> Interview + Hire</button></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2"><Link to="/library" className="rounded-full bg-white/5 px-3.5 py-2 text-[11px] font-bold text-white hover:bg-white/10">Deliver output → Library</Link><Link to="/treasury" className="rounded-full bg-white/5 px-3.5 py-2 text-[11px] font-bold text-white hover:bg-white/10">Treasury</Link><button onClick={() => resetTokens(c)} className="flex items-center gap-1 rounded-full bg-white/5 px-3.5 py-2 text-[11px] font-bold text-slate-300 hover:bg-white/10"><RotateCcw size={11} /> New day (reset tokens)</button><button onClick={() => borrowTokens(c)} className="flex items-center gap-1 rounded-full bg-teal-500/15 px-3.5 py-2 text-[11px] font-bold text-teal-200 hover:bg-teal-500/25">🏦 Borrow 10k tokens</button></div>
          </motion.div>); })}</div>
      )}
    </div>
  );
}

/* ---------------- DISPATCH INBOX ---------------- */
export function DispatchPage() {
  const [items, setItems] = useState<InboxItem[]>([]); const [companies, setCompanies] = useState<Company[]>([]); const [buildings, setBuildings] = useState<Building[]>([]); const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const [form, setForm] = useState({ source: 'owner', title: '', detail: '', building_slug: 'operations-tower', company_id: '', agent_name: '' });
  const load = async () => { setLoading(true); setErr(''); try { const [i, c, b, a] = await Promise.all([api('/api/dispatch'), api('/api/companies'), api('/api/buildings'), api('/api/agents')]); setItems(i); setCompanies(c); setBuildings(mergeBuildings(b) as Building[]); setAgents(a); } catch (e: unknown) { setErr(errorMessage(e)); } finally { setLoading(false); } };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- load() updates state after asynchronous API responses.
  useEffect(() => { void load(); }, []);
  const bName = (s: string) => buildings.find(b => b.slug === s)?.name || s;
  const submit = async (e: React.FormEvent) => { e.preventDefault(); if (!form.title.trim()) { setNote('Work title is required.'); return; } try { await api('/api/dispatch', { method: 'POST', body: JSON.stringify({ ...form, company_id: form.company_id ? Number(form.company_id) : null }) }); setNote('Work received in the Dispatch Inbox. Dispatch it below to create a live task in City Operations.'); setForm({ source: 'owner', title: '', detail: '', building_slug: 'operations-tower', company_id: '', agent_name: '' }); load(); } catch (e2: unknown) { setNote(errorMessage(e2)); } };
  const act = async (it: InboxItem, action: string) => { try { const r = await api('/api/dispatch', { method: 'PUT', body: JSON.stringify({ id: it.id, action }) }); setNote(action === 'dispatch' ? `Dispatched! Task #${r.task?.id} created in City Operations — track it under Tasks.` : 'Marked done.'); load(); } catch (e: unknown) { setNote('⚠ ' + errorMessage(e)); } };
  const srcLabel = (s: string) => s === 'claude_code' ? '💻 Claude Code / external order' : s === 'city' ? '🏙️ City department' : '👑 City Owner';
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <PageHead title="Work Inbox & Dispatch" sub="Work enters the city here — from you (the Owner), from Claude Code / external work orders you paste in, or from city departments. Dispatching creates a real task in City Operations. Honest note: there is no live Claude Code connection; that source means an order prepared outside and submitted here." badge="live" />
      <FlowBar step={0} />
      {note && <p className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">{note}</p>}
      <form onSubmit={submit} className="mb-5 rounded-3xl border border-amber-500/20 bg-white/[0.03] p-4">
        <p className="flex items-center gap-2 text-sm font-bold text-white"><Inbox size={16} className="text-amber-400" /> Submit new work to the city</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Work title * (e.g. Produce festival promo video)" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none sm:col-span-2" />
          <input value={form.detail} onChange={e => setForm({ ...form, detail: e.target.value })} placeholder="Details / brief (paste Claude Code output summary here)" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none sm:col-span-2" />
          <select value={form.source} onChange={e => setForm({ ...form, source: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white"><option value="owner">👑 From City Owner (me)</option><option value="claude_code">💻 From Claude Code / external</option><option value="city">🏙️ From a city department</option></select>
          <select value={form.building_slug} onChange={e => setForm({ ...form, building_slug: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white">{buildings.map(b => <option key={b.slug} value={b.slug}>{b.name}</option>)}</select>
          <select value={form.company_id} onChange={e => setForm({ ...form, company_id: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white"><option value="">Company (optional)</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select value={form.agent_name} onChange={e => setForm({ ...form, agent_name: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white"><option value="">Suggested agent (optional)</option>{agents.map(a => <option key={a.id} value={a.name}>{a.name} — {a.role}</option>)}</select>
        </div>
        <button className="mt-3 rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 px-5 py-2.5 text-xs font-black text-slate-950">SEND TO INBOX</button>
      </form>
      {loading ? <Spinner label="Loading inbox…" /> : err ? (isSetupError(err) ? <SetupRequired onRetry={load} /> : <ErrorBox message={err} onRetry={load} />) : items.length === 0 ? <Empty>Inbox zero — no work waiting. Submit the first job above.</Empty> : (
        <div className="space-y-2.5">{items.map(it => (<div key={it.id} className="rounded-3xl border border-white/10 bg-white/[0.03] p-4"><div className="flex flex-wrap items-center gap-2"><p className="font-semibold text-white">{it.title}</p><span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${it.status === 'new' ? 'bg-sky-500/20 text-sky-300' : it.status === 'dispatched' ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300'}`}>{it.status.toUpperCase()}</span><span className="ml-auto text-[11px] text-slate-500">{timeAgo(it.created_at)}</span></div><p className="mt-1 text-xs text-slate-400">{srcLabel(it.source)} · 📍 {bName(it.building_slug)}{it.company_id ? ' · 🏢 ' + (companies.find(c => c.id === it.company_id)?.name || '') : ''}{it.agent_name ? ' · 👤 ' + it.agent_name : ''}</p>{it.detail && <p className="mt-1.5 text-[13px] leading-relaxed text-slate-300">{it.detail}</p>}<div className="mt-2.5 flex flex-wrap gap-1.5">{it.status === 'new' && <button onClick={() => act(it, 'dispatch')} className="flex items-center gap-1 rounded-full bg-amber-400 px-3.5 py-2 text-[11px] font-black text-slate-950"><Send size={12} /> Dispatch → City Operations task</button>}{it.status === 'dispatched' && <><Link to="/tasks" className="rounded-full bg-sky-500/20 px-3.5 py-2 text-[11px] font-bold text-sky-200">Track in Tasks →</Link><button onClick={() => act(it, 'done')} className="flex items-center gap-1 rounded-full bg-emerald-500/20 px-3.5 py-2 text-[11px] font-bold text-emerald-200"><CheckCircle2 size={12} /> Mark done</button></>}</div></div>))}</div>
      )}
    </div>
  );
}

/* ---------------- OUTPUT RESOURCE LIBRARY ---------------- */
export function LibraryPage() {
  const { user } = useAuth();
  const myName = user ? (user.user_metadata?.full_name || user.email?.split('@')[0] || 'Citizen') : 'Guest Citizen';
  const [outputs, setOutputs] = useState<Output[]>([]); const [reviews, setReviews] = useState<Review[]>([]); const [companies, setCompanies] = useState<Company[]>([]); const [members, setMembers] = useState<Member[]>([]); const [buildings, setBuildings] = useState<Building[]>([]);
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const [form, setForm] = useState({ title: '', type: 'report', company_id: '', agent_name: '', tokens_used: 2500 });
  const [ownerToken, setOwnerToken] = useState(''); const [contentById, setContentById] = useState<Record<number, string>>({}); const [contentErrors, setContentErrors] = useState<Record<number, string>>({}); const [contentBusy, setContentBusy] = useState<Record<number, boolean>>({}); const [artifactFilesById, setArtifactFilesById] = useState<Record<number, Array<{ path: string; content: string; mime_type: string; size_bytes: number }>>>({});
  const [liked, setLiked] = useState<number[]>(() => JSON.parse(localStorage.getItem('ar-out-liked') || '[]'));
  const [openId, setOpenId] = useState<number | null>(null); const [stars, setStars] = useState(5); const [comment, setComment] = useState('');
  const [filter, setFilter] = useState('All');
  const [resources, setResources] = useState<Resource[]>([]); const [resForm, setResForm] = useState(EMPTY_REFERENCE_FORM); const [resQ, setResQ] = useState(''); const [resCategory, setResCategory] = useState('all'); const [resourceFile, setResourceFile] = useState<File | null>(null); const [fileBusy, setFileBusy] = useState(false);
  const load = async () => { setLoading(true); setErr(''); try { const [o, r, c, m, b, res] = await Promise.all([api('/api/outputs'), api('/api/reviews'), api('/api/companies'), api('/api/members'), api('/api/buildings'), api('/api/resources', { headers: ownerToken.trim() ? { Authorization: 'Bearer ' + ownerToken.trim() } : {} })]); setOutputs(o); setReviews(r); setCompanies(c); setMembers(m); setBuildings(mergeBuildings(b) as Building[]); setResources(res); } catch (e: unknown) { setErr(errorMessage(e)); } finally { setLoading(false); } };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- load() updates state after asynchronous API responses.
  useEffect(() => { void load(); }, []);
  useEffect(() => { localStorage.setItem('ar-out-liked', JSON.stringify(liked)); }, [liked]);
  const cName = (id: number) => companies.find(c => c.id === id)?.name || 'Company #' + id;
  const bName = (s: string) => buildings.find(b => b.slug === s)?.name || s;
  const selCompany = companies.find(c => c.id === Number(form.company_id));
  const activeAgents = selCompany ? members.filter(m => m.company_id === selCompany.id && m.is_active) : [];
  const addResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerToken.trim()) { setNote('Owner lifecycle token required to add or remove Store 1 references.'); return; }
    if (!resForm.title.trim()) { setNote('Resource title is required.'); return; }
    try {
      await api('/api/resources', { method: 'POST', headers: { Authorization: 'Bearer ' + ownerToken.trim() }, body: JSON.stringify(resForm) });
      setNote('Reference link saved in Store 1. Agents can search it before production.');
      setResForm(EMPTY_REFERENCE_FORM);
      await load();
    } catch (e2: unknown) { setNote('⚠ ' + errorMessage(e2)); }
  };
  const delResource = async (r: Resource) => {
    if (!ownerToken.trim()) { setNote('Owner lifecycle token required to delete Store 1 resources.'); return; }
    try {
      await api('/api/resources', { method: 'DELETE', headers: { Authorization: 'Bearer ' + ownerToken.trim() }, body: JSON.stringify({ id: r.id }) });
      await load();
    } catch (e2: unknown) { setNote('⚠ ' + errorMessage(e2)); }
  };
  const uploadResourceFile = async () => {
    if (!ownerToken.trim()) { setNote('Owner lifecycle token required to upload reference files.'); return; }
    if (!resourceFile) { setNote('Choose a file from your device first.'); return; }
    setFileBusy(true);
    try {
      const metadata = {
        title: resForm.title.trim() || resourceFile.name,
        file_name: resourceFile.name,
        mime_type: resourceFile.type || 'application/octet-stream',
        size_bytes: resourceFile.size,
        tags: resForm.tags,
        category: resForm.category, subcategory: resForm.subcategory,
        reference_kind: resForm.reference_kind, description: resForm.description,
        attribution: resForm.attribution, license: resForm.license, version_label: resForm.version_label,
      };
      const headers = { Authorization: 'Bearer ' + ownerToken.trim() };
      const prepared = await api<{ path: string; token: string }>('/api/resource-files', {
        method: 'POST', headers, body: JSON.stringify({ action: 'prepare', ...metadata }),
      });
      const { error: uploadError } = await supabase.storage
        .from('autopolis-reference-assets')
        .uploadToSignedUrl(prepared.path, prepared.token, resourceFile, {
          contentType: metadata.mime_type,
          upsert: false,
        });
      if (uploadError) throw uploadError;
      await api('/api/resource-files', {
        method: 'POST', headers, body: JSON.stringify({ action: 'complete', path: prepared.path, ...metadata }),
      });
      setNote('File uploaded to the private reference gallery and indexed in Store 1.');
      setResourceFile(null);
      setResForm(EMPTY_REFERENCE_FORM);
      await load();
    } catch (e2: unknown) { setNote('⚠ ' + (errorMessage(e2) || 'Reference file upload failed')); }
    finally { setFileBusy(false); }
  };
  const shownRes = resources.filter(r => (resCategory === 'all' || r.category === resCategory) && (r.title + r.type + r.category + r.subcategory + r.description + r.tags + r.reference_kind + r.attribution).toLowerCase().includes(resQ.toLowerCase()));
  const deliver = async (e: React.FormEvent) => { e.preventDefault(); if (!form.title.trim() || !form.company_id) { setNote('Title and company are required.'); return; } try { await api('/api/outputs', { method: 'POST', body: JSON.stringify({ ...form, company_id: Number(form.company_id), building_slug: selCompany?.building_slug }) }); setNote('Output delivered to the Resource Library (Grand Library). Tokens deducted from today’s budget. Now get it reviewed ★'); setForm({ title: '', type: 'report', company_id: '', agent_name: '', tokens_used: 2500 }); load(); } catch (e2: unknown) { setNote('⚠ ' + errorMessage(e2)); } };
  const loadOutputContent = async (o: Output) => {
    setContentBusy(prev => ({ ...prev, [o.id]: true }));
    setContentErrors(prev => ({ ...prev, [o.id]: '' }));
    try {
      const headers: Record<string, string> = ownerToken.trim() ? { Authorization: 'Bearer ' + ownerToken.trim() } : {};
      const result = await api<Output>('/api/outputs?id=' + o.id + '&include_content=1', { headers });
      setContentById(prev => ({ ...prev, [o.id]: result.content || '' }));
      const files = await api<Array<{ path: string; content: string; mime_type: string; size_bytes: number }>>('/api/deliverable-files?output_id=' + o.id, { headers });
      setArtifactFilesById(prev => ({ ...prev, [o.id]: Array.isArray(files) ? files : [] }));
    } catch (e: unknown) {
      setContentErrors(prev => ({ ...prev, [o.id]: errorMessage(e) || 'Could not load deliverable content.' }));
    } finally {
      setContentBusy(prev => ({ ...prev, [o.id]: false }));
    }
  };
  const view = async (o: Output) => {
    const opening = openId !== o.id;
    setOpenId(opening ? o.id : null);
    if (opening) {
      if (contentById[o.id] === undefined) void loadOutputContent(o);
      try { await api('/api/outputs', { method: 'PUT', body: JSON.stringify({ id: o.id, action: 'view' }) }); setOutputs(prev => prev.map(x => x.id === o.id ? { ...x, views: x.views + 1 } : x)); } catch { /* noop */ }
    }
  };
  const copyArtifactFile = async (file: { path: string; content: string }) => {
    try { await navigator.clipboard.writeText(file.content); setNote('Copied ' + file.path + ' to clipboard.'); }
    catch { setNote('Clipboard access failed for ' + file.path + '. Open the file content and copy it manually.'); }
  };
  const downloadSourceZip = async (o: Output) => {
    try {
      const headers: Record<string, string> = ownerToken.trim() ? { Authorization: 'Bearer ' + ownerToken.trim() } : {};
      const response = await fetch('/api/download-deliverable?output_id=' + o.id, { headers });
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error || 'ZIP download failed');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'autopolis-deliverable-' + o.id + '.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setNote('Downloaded source package for “' + o.title + '”.');
    } catch (e: unknown) { setNote('⚠ ' + (errorMessage(e) || 'ZIP download failed')); }
  };
  const submitDraftForReview = async (o: Output) => {
    if (!ownerToken.trim()) { setNote('Owner token required to submit a draft to the public Library.'); return; }
    try {
      await api('/api/outputs', { method: 'PUT', headers: { Authorization: 'Bearer ' + ownerToken.trim() }, body: JSON.stringify({ id: o.id, action: 'submit_for_review' }) });
      setNote('Owner approved the draft for public Library review. Citizens can now view and rate it.');
      setOutputs(prev => prev.map(x => x.id === o.id ? { ...x, status: 'in_library' } : x));
    } catch (e: unknown) { setNote('⚠ ' + errorMessage(e)); }
  };
  const like = async (o: Output) => { const has = liked.includes(o.id); setLiked(has ? liked.filter(i => i !== o.id) : [...liked, o.id]); try { await api('/api/outputs', { method: 'PUT', body: JSON.stringify({ id: o.id, action: has ? 'unlike' : 'like' }) }); load(); } catch { /* noop */ } };
  const review = async (o: Output) => { if (o.status === 'draft') { setNote('Draft is private. Owner must submit it to the Library before citizens can review.'); return; } try { await api('/api/reviews', { method: 'POST', body: JSON.stringify({ output_id: o.id, reviewer_name: myName, stars, comment }) }); setComment(''); setNote(`Review saved: ${stars}★ for “${o.title}”. Reviewed outputs become eligible for Awards & Publishing.`); load(); } catch (e: unknown) { setNote('⚠ ' + errorMessage(e)); } };
  const shown = outputs.filter(o => filter === 'All' || o.status === filter);
  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <PageHead title="Output Resource Library" sub="Housed in the Grand Library. Companies deliver finished work here (spending tokens), citizens review it with stars, views & likes — then top work flows to the Award Center and Publishing Center." badge="live" />
      <FlowBar step={2} />
      {note && <p className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">{note}</p>}
      <div className="mb-4 rounded-2xl border border-white/10 bg-white/[0.02] p-3"><label className="block text-xs font-bold text-slate-300">Owner token · manage reference files and links, and view private company drafts<input type="password" value={ownerToken} onChange={e => { setOwnerToken(e.target.value); if (!e.target.value) { setContentById({}); setContentErrors({}); setArtifactFilesById({}); } }} autoComplete="off" placeholder="Paste owner lifecycle token (not stored)" onBlur={() => { if (ownerToken.trim()) load(); }} className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" /></label><p className="mt-1.5 text-[10px] text-slate-500">This token is used only for owner-authorized Store 1 uploads/deletes and private draft access. It is not stored in the browser.</p></div>
      <div className="mb-5 rounded-3xl border border-orange-500/25 bg-orange-500/[0.04] p-4">
        <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">🌐 STORE 1 — CENTRAL REFERENCE BUILDING <span className="text-xs font-normal text-slate-500">all domains · owner-managed · searchable by authorized company agents</span></p>
        <form onSubmit={addResource} className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <input value={resForm.title} onChange={e => setResForm({ ...resForm, title: e.target.value })} placeholder="Reference title *" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none lg:col-span-2" />
          <input value={resForm.url} onChange={e => setResForm({ ...resForm, url: e.target.value })} placeholder="Website / source URL (optional)" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none lg:col-span-2" />
          <select value={resForm.category} onChange={e => setResForm({ ...resForm, category: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white">{REFERENCE_CATEGORY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          <input value={resForm.subcategory} onChange={e => setResForm({ ...resForm, subcategory: e.target.value })} placeholder="Subcategory / software (Godot, Blender…)" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
          <select value={resForm.reference_kind} onChange={e => setResForm({ ...resForm, reference_kind: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white">{REFERENCE_KIND_OPTIONS.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select>
          <select value={resForm.type} onChange={e => setResForm({ ...resForm, type: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white">{['reference', 'asset', 'link', 'guide', 'dataset'].map(t => <option key={t}>{t}</option>)}</select>
          <textarea value={resForm.description} onChange={e => setResForm({ ...resForm, description: e.target.value })} placeholder="What is this reference useful for? Add workflow, tools and key lessons…" rows={2} className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none lg:col-span-4" />
          <input value={resForm.tags} onChange={e => setResForm({ ...resForm, tags: e.target.value })} placeholder="Search tags (comma separated)" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
          <input value={resForm.attribution} onChange={e => setResForm({ ...resForm, attribution: e.target.value })} placeholder="Creator / attribution" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
          <input value={resForm.license} onChange={e => setResForm({ ...resForm, license: e.target.value })} placeholder="License / usage rights" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
          <input value={resForm.version_label} onChange={e => setResForm({ ...resForm, version_label: e.target.value })} placeholder="Version / date (optional)" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
          <button className="rounded-xl bg-orange-400 py-2.5 text-xs font-black text-slate-950 lg:col-span-4">ADD REFERENCE TO STORE 1</button>
        </form>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
          <label className="flex min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-xs text-slate-300">
            <span className="shrink-0">Gallery / file</span>
            <input type="file" onChange={e => setResourceFile(e.target.files?.[0] || null)} className="min-w-0 w-full text-xs text-slate-300 file:mr-2 file:rounded-lg file:border-0 file:bg-white/10 file:px-2 file:py-1.5 file:text-xs file:font-bold file:text-white" />
          </label>
          <button type="button" onClick={uploadResourceFile} disabled={fileBusy || !resourceFile} className="rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-black text-slate-950 disabled:opacity-40">{fileBusy ? 'UPLOADING…' : 'UPLOAD FILE'}</button>
        </div>
        <p className="mt-1 text-[10px] text-slate-500">Private bucket · media, documents, datasets, source/project files and 3D assets · max 100 MB per file. Active/executable content is blocked.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_260px]">
          <input value={resQ} onChange={e => setResQ(e.target.value)} placeholder="🔎 Search title, software, description, source, type or tag…" className="w-full rounded-full border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" />
          <select value={resCategory} onChange={e => setResCategory(e.target.value)} className="rounded-full border border-white/10 bg-[#151228] px-4 py-2.5 text-sm text-white"><option value="all">All reference domains</option>{REFERENCE_CATEGORY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </div>
        {shownRes.length === 0 ? <p className="mt-2 text-xs text-slate-500">No resources match. Add a website link or upload a file above.</p> : <div className="mt-3 grid gap-2 sm:grid-cols-2">{shownRes.map(r => (<div key={r.id} className="overflow-hidden rounded-2xl bg-black/25 p-3">{r.file_url && r.mime_type?.startsWith('image/') && <a href={r.file_url} target="_blank" rel="noreferrer"><img src={r.file_url} alt={r.title} loading="lazy" className="mb-2 max-h-48 w-full rounded-xl object-contain bg-black/30" /></a>}{r.file_url && r.mime_type?.startsWith('video/') && <video src={r.file_url} controls preload="metadata" className="mb-2 max-h-52 w-full rounded-xl bg-black" />}{r.file_url && r.mime_type?.startsWith('audio/') && <audio src={r.file_url} controls preload="metadata" className="mb-2 w-full" />}{r.file_url && !r.mime_type?.startsWith('image/') && !r.mime_type?.startsWith('video/') && !r.mime_type?.startsWith('audio/') && <a href={r.file_url} target="_blank" rel="noreferrer" className="mb-2 inline-flex text-xs font-bold text-amber-200 underline">Open / download file ↗</a>}<div className="flex items-start gap-2.5"><span className="text-lg">{r.storage_path ? '📁' : r.type === 'link' ? '🔗' : r.type === 'guide' ? '📖' : r.type === 'dataset' ? '🗃️' : '📌'}</span><div className="min-w-0 flex-1">{r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="break-all text-[13px] font-bold text-amber-200 underline">{r.title} ↗</a> : <p className="text-[13px] font-bold text-white">{r.title}</p>}<p className="text-[10px] text-slate-500">{REFERENCE_CATEGORY_OPTIONS.find(([value]) => value === r.category)?.[1] || 'General'} · {r.subcategory || r.reference_kind || r.type} · by {r.added_by} · {timeAgo(r.created_at)}{r.size_bytes ? ' · ' + (r.size_bytes / 1048576).toFixed(1) + ' MB' : ''}{r.tags ? ' · #' + r.tags.split(',').map(s => s.trim()).join(' #') : ''}{r.license ? ' · ' + r.license : ''}</p>{r.description && <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-400">{r.description}</p>}</div><button onClick={() => delResource(r)} className="shrink-0 rounded-full bg-white/5 p-1.5 text-slate-400 hover:text-red-300" aria-label={'Delete ' + r.title}><Trash2 size={12} /></button></div></div>))}</div>}
      </div>
      <p className="mb-2 text-xs font-black tracking-widest text-slate-300">📦 STORE 2 — COMPANY OUTPUTS (deliver → review → awards → publish)</p>
      <form onSubmit={deliver} className="mb-5 rounded-3xl border border-amber-500/20 bg-white/[0.03] p-4">
        <p className="flex items-center gap-2 text-sm font-bold text-white"><LibraryBig size={16} className="text-amber-400" /> Deliver a finished output <span className="text-xs font-normal text-slate-500">(company task result → library shelf)</span></p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          <input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Output title *" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none lg:col-span-2" />
          <select value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white">{Object.keys(TYPE_ICON).map(t => <option key={t} value={t}>{TYPE_ICON[t]} {t}</option>)}</select>
          <select value={form.company_id} onChange={e => setForm({ ...form, company_id: e.target.value, agent_name: '' })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white"><option value="">Company *</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name} ({fmt(remaining(c))} tokens left)</option>)}</select>
          <label className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300"><Zap size={13} className="text-amber-400" /> Tokens <input type="number" min={0} step={100} value={form.tokens_used} onChange={e => setForm({ ...form, tokens_used: Number(e.target.value) })} className="w-full bg-transparent text-sm font-bold text-white focus:outline-none" /></label>
          <select value={form.agent_name} onChange={e => setForm({ ...form, agent_name: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white lg:col-span-5"><option value="">Produced by (active company agent)</option>{activeAgents.map(m => <option key={m.id} value={m.agent_name}>{m.agent_name} (active)</option>)}{selCompany && activeAgents.length === 0 && <option value="" disabled>⚠ No ACTIVE agents — activate up to 2 in Companies first</option>}</select>
        </div>
        <button className="mt-3 rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 px-5 py-2.5 text-xs font-black text-slate-950">DELIVER TO LIBRARY</button>
        <span className="ml-2 text-[11px] text-slate-500">Agents “visit” the Grand Library to deliver — visits are simulated & logged in Operations activity.</span>
      </form>
      <div className="mb-3 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{['All', 'in_library', 'reviewed', 'published'].map(f => <button key={f} onClick={() => setFilter(f)} className={`shrink-0 rounded-full px-3.5 py-2 text-[11px] font-bold ${filter === f ? 'bg-amber-400 text-slate-950' : 'bg-white/5 text-slate-200'}`}>{f === 'in_library' ? 'On shelf' : f}</button>)}</div>
      {loading ? <Spinner label="Opening the Resource Library…" /> : err ? (isSetupError(err) ? <SetupRequired onRetry={load} /> : <ErrorBox message={err} onRetry={load} />) : shown.length === 0 ? <Empty>No outputs on this shelf yet. Deliver the first one above.</Empty> : (
        <div className="grid gap-3.5 md:grid-cols-2">{shown.map((o, i) => { const avg = avgStars(reviews, o.id); const rc = reviews.filter(r => r.output_id === o.id).length; return (
          <motion.div key={o.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i * 0.04, 0.3) }} className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-start gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500/12 text-xl">{TYPE_ICON[o.type] || '📦'}</span><div className="min-w-0 flex-1"><h3 className="text-[15px] font-bold leading-snug text-white">{o.title}</h3><p className="mt-0.5 text-[11px] text-slate-400">🏢 {cName(o.company_id)} · 👤 {o.agent_name} · 📍 <Link to={'/building/' + o.building_slug} className="text-amber-300 underline">{bName(o.building_slug)}</Link></p></div><span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] font-black ${o.status === 'published' ? 'bg-emerald-500/20 text-emerald-300' : o.status === 'reviewed' ? 'bg-violet-500/20 text-violet-300' : 'bg-sky-500/20 text-sky-300'}`}>{o.status === 'in_library' ? 'ON SHELF' : o.status.toUpperCase()}</span></div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300"><span className="flex items-center gap-1.5"><Stars value={avg} />{avg ? avg.toFixed(1) + '★' : 'no reviews'} ({rc})</span><span className="flex items-center gap-1"><Eye size={12} />{fmt(o.views)}</span><span className="flex items-center gap-1"><Heart size={12} className="text-pink-400" />{fmt(o.likes)}</span><span className="flex items-center gap-1"><Zap size={12} className="text-amber-400" />{fmt(o.tokens_used)} tok</span>{o.status === 'published' && <span className="flex items-center gap-1 font-bold text-emerald-300"><Coins size={12} />earned {fmt(o.earning_coins)}</span>}</div>
            <div className="mt-3 flex gap-1.5"><button onClick={() => view(o)} className="flex items-center gap-1 rounded-full bg-white/5 px-3.5 py-2 text-[11px] font-bold text-white hover:bg-white/10"><Eye size={12} /> {openId === o.id ? 'Close' : 'View & review'}</button><button onClick={() => like(o)} className={`flex items-center gap-1 rounded-full px-3.5 py-2 text-[11px] font-bold ${liked.includes(o.id) ? 'bg-pink-500/20 text-pink-300' : 'bg-white/5 text-slate-200 hover:bg-white/10'}`}><Heart size={12} fill={liked.includes(o.id) ? 'currentColor' : 'none'} /> Like</button>{o.status !== 'published' && <Link to="/publishing" className="ml-auto rounded-full bg-amber-400/15 px-3.5 py-2 text-[11px] font-bold text-amber-200">Publish →</Link>}</div>
            {openId === o.id && (<div className="mt-3 rounded-2xl bg-black/25 p-3">
              {contentBusy[o.id] ? <p className="text-xs text-slate-400">Loading deliverable…</p> : contentById[o.id] !== undefined ? <details open className="mb-3 rounded-xl border border-emerald-400/15 bg-emerald-500/5 p-3"><summary className="cursor-pointer text-xs font-bold text-emerald-200">Deliverable · {contentById[o.id].length.toLocaleString()} characters</summary><pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-200">{contentById[o.id]}</pre></details> : <p className="mb-3 text-xs text-amber-200">{contentErrors[o.id] || (o.status === 'draft' ? 'Private draft. Enter owner token to view and approve it.' : 'Deliverable content not available.')}</p>}
              {artifactFilesById[o.id]?.length > 0 && <div className="mb-3 rounded-xl border border-sky-400/15 bg-sky-500/5 p-3"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><p className="text-[11px] font-black tracking-widest text-sky-200">SOURCE FILES ({artifactFilesById[o.id].length})</p><button disabled={o.status === 'draft' && !ownerToken.trim()} onClick={() => void downloadSourceZip(o)} className="rounded-full bg-sky-300 px-3 py-1.5 text-[10px] font-black text-slate-950 disabled:opacity-40">DOWNLOAD SOURCE ZIP</button></div>{artifactFilesById[o.id]?.map(file => <details key={file.path} className="mb-1.5 rounded-lg bg-black/20 p-2"><summary className="cursor-pointer text-xs font-semibold text-slate-200">{file.path} · {file.size_bytes.toLocaleString()} bytes</summary><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-300">{file.content}</pre><button onClick={() => void copyArtifactFile(file)} className="mt-2 rounded-full bg-white/10 px-3 py-1.5 text-[10px] font-bold text-white">COPY FILE</button></details>)}</div>}
              {o.status === 'draft' && contentById[o.id] && <button onClick={() => void submitDraftForReview(o)} className="mb-3 rounded-full bg-emerald-400 px-4 py-2 text-[11px] font-black text-slate-950">OWNER APPROVE → SUBMIT TO LIBRARY</button>}
              <p className="text-[11px] font-black tracking-widest text-slate-300">REVIEWS ({rc})</p>
              {rc === 0 ? <p className="mt-1 text-xs text-slate-500">No reviews yet — be the first to rate this work.</p> : reviews.filter(r => r.output_id === o.id).map(r => (<div key={r.id} className="mt-2 border-l-2 border-amber-500/30 pl-2.5"><p className="flex items-center gap-2 text-xs text-slate-200"><b>{r.reviewer_name}</b><Stars value={r.stars} size={11} /><span className="text-[10px] text-slate-500">{timeAgo(r.created_at)}</span></p>{r.comment && <p className="text-xs text-slate-400">{r.comment}</p>}</div>))}
              {o.status === 'draft' ? <p className="mt-2 text-xs text-slate-500">Owner must submit this draft before public reviews.</p> : <><div className="mt-3 flex items-center gap-1">{[1, 2, 3, 4, 5].map(s => <button key={s} onClick={() => setStars(s)} aria-label={s + ' stars'}><Star size={22} className={s <= stars ? 'text-amber-400' : 'text-slate-600'} fill={s <= stars ? 'currentColor' : 'none'} /></button>)}<span className="ml-1 text-xs font-bold text-amber-200">{stars}★ as {myName}</span></div>
              <div className="mt-2 flex gap-2"><input value={comment} onChange={e => setComment(e.target.value)} placeholder="Add a review comment…" className="flex-1 rounded-full border border-white/10 bg-white/5 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" /><button onClick={() => review(o)} className="rounded-full bg-amber-400 px-4 text-xs font-black text-slate-950">Review ★</button></div></>}
            </div>)}
          </motion.div>); })}</div>
      )}
    </div>
  );
}

/* ---------------- AWARD CENTER + LEADERBOARDS ---------------- */
export function AwardsPage() {
  const [companies, setCompanies] = useState<Company[]>([]); const [outputs, setOutputs] = useState<Output[]>([]); const [reviews, setReviews] = useState<Review[]>([]); const [awards, setAwards] = useState<Award[]>([]);
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(''); const [note, setNote] = useState('');
  const [board, setBoard] = useState<'money' | 'tasks' | 'tokens' | 'budget'>('money');
  const [form, setForm] = useState({ output_id: '', category: 'Royal Excellence Award', prize_coins: 250 });
  const load = async () => { setLoading(true); setErr(''); try { const [c, o, r, a] = await Promise.all([api('/api/companies'), api('/api/outputs'), api('/api/reviews'), api('/api/awards')]); setCompanies(c); setOutputs(o); setReviews(r); setAwards(a); } catch (e: unknown) { setErr(errorMessage(e)); } finally { setLoading(false); } };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- load() updates state after asynchronous API responses.
  useEffect(() => { void load(); }, []);
  const rows = useMemo(() => companies.map(c => { const outs = outputs.filter(o => o.company_id === c.id); return { c, money: c.balance_coins, tasks: outs.filter(o => o.status === 'published').length, outputs: outs.length, tokens: outs.reduce((s, o) => s + o.tokens_used, 0), usedToday: c.tokens_used_today, left: remaining(c), earned: outs.reduce((s, o) => s + o.earning_coins, 0) + awards.filter(a => outs.some(o => o.id === a.output_id)).reduce((s, a) => s + a.prize_coins, 0) }; }), [companies, outputs, awards]);
  const sorted = [...rows].sort((a, b) => board === 'money' ? b.money - a.money : board === 'tasks' ? b.tasks - a.tasks || b.outputs - a.outputs : board === 'tokens' ? b.tokens - a.tokens : b.left - a.left);
  const eligible = outputs.filter(o => reviews.some(r => r.output_id === o.id)).sort((a, b) => avgStars(reviews, b.id) - avgStars(reviews, a.id));
  const give = async (e: React.FormEvent) => { e.preventDefault(); if (!form.output_id) { setNote('Choose a reviewed output first.'); return; } try { await api('/api/awards', { method: 'POST', body: JSON.stringify({ output_id: Number(form.output_id), category: form.category, prize_coins: Number(form.prize_coins) }) }); setNote('🏆 Award granted! Prize credited to the company Treasury and auto-posted on Autopolis Social (#Awards).'); load(); } catch (e2: unknown) { setNote('⚠ ' + errorMessage(e2)); } };
  const medal = (i: number) => i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`;
  const boardVal = (r: typeof rows[0]) => board === 'money' ? fmt(r.money) + ' coins' : board === 'tasks' ? r.tasks + ' published · ' + r.outputs + ' outputs' : board === 'tokens' ? fmt(r.tokens) + ' tok (all outputs) · ' + fmt(r.usedToday) + ' today' : fmt(r.left) + ' tokens left today';
  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <PageHead title="Award Center & Leaderboards" sub="The Information Market floor of the Commerce Exchange: live company rankings by money, tasks done, token usage and today's remaining budget — all computed from real database records. Awards credit the Treasury and auto-post to Autopolis Social." badge="live" />
      <FlowBar step={4} />
      {note && <p className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">{note}</p>}
      {loading ? <Spinner label="Loading leaderboards…" /> : err ? (isSetupError(err) ? <SetupRequired onRetry={load} /> : <ErrorBox message={err} onRetry={load} />) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
          <div className="rounded-3xl border border-amber-500/20 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center gap-2"><h3 className="flex items-center gap-2 text-sm font-bold text-white"><Crown size={16} className="text-amber-400" /> COMPANY LEADERBOARD</h3><div className="ml-auto flex flex-wrap gap-1.5">{([['money', '🪙 Money'], ['tasks', '✅ Tasks done'], ['tokens', '⚡ Token usage'], ['budget', '🔋 Budget left today']] as const).map(([k, l]) => <button key={k} onClick={() => setBoard(k)} className={`rounded-full px-3 py-1.5 text-[11px] font-bold ${board === k ? 'bg-amber-400 text-slate-950' : 'bg-white/5 text-slate-200'}`}>{l}</button>)}</div></div>
            {sorted.length === 0 ? <p className="mt-3 text-sm text-slate-500">No companies yet — <Link to="/companies" className="text-amber-300 underline">found one</Link> to start the race.</p> : <div className="mt-3 space-y-2">{sorted.map((r, i) => (<motion.div key={r.c.id} initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.05 }} className={`flex items-center gap-3 rounded-2xl border p-3 ${i === 0 ? 'border-amber-400 bg-amber-400/10 shadow-[0_0_25px_rgba(201,162,39,0.18)]' : 'border-white/10 bg-black/20'}`}><span className="w-9 shrink-0 text-center text-lg">{medal(i)}</span><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg" style={{ background: r.c.color + '2e' }}>🏢</span><span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-white">{r.c.name}</span><span className="block text-[11px] text-slate-400">{r.c.industry} · earned {fmt(r.earned)} coins total</span></span><span className="shrink-0 text-right"><span className="block text-sm font-black text-amber-200">{boardVal(r)}</span><span className="block text-[10px] text-slate-500">rank #{i + 1}</span></span></motion.div>))}</div>}
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">Definitions (honest & live): <b className="text-slate-300">Money</b> = Treasury balance · <b className="text-slate-300">Tasks done</b> = published outputs (deliverables completed) · <b className="text-slate-300">Token usage</b> = tokens recorded on outputs + today's spend · <b className="text-slate-300">Budget left</b> = daily budget − used today (reset in Companies).</p>
          </div>
          <div className="space-y-5">
            <form onSubmit={give} className="rounded-3xl border border-amber-500/25 bg-gradient-to-b from-amber-500/[0.07] to-transparent p-4">
              <p className="flex items-center gap-2 text-sm font-bold text-white"><Trophy size={16} className="text-amber-400" /> Give an award</p>
              <p className="mt-1 text-[11px] text-slate-400">Only reviewed outputs are eligible. Prize goes to the company Treasury + auto-post + notification.</p>
              <select value={form.output_id} onChange={e => setForm({ ...form, output_id: e.target.value })} className="mt-3 w-full rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white"><option value="">Choose reviewed output…</option>{eligible.map(o => <option key={o.id} value={o.id}>{avgStars(reviews, o.id).toFixed(1)}★ · {o.title}</option>)}</select>
              {eligible.length === 0 && <p className="mt-1.5 text-[11px] text-amber-200">No reviewed outputs yet — review work in the <Link to="/library" className="underline">Resource Library</Link> first.</p>}
              <div className="mt-2 grid grid-cols-2 gap-2"><select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} className="rounded-xl border border-white/10 bg-[#151228] px-3 py-2.5 text-sm text-white">{['Royal Excellence Award', 'Best Research', 'Best Design', 'Best Video', 'Citizen Choice', 'Innovation Star'].map(c => <option key={c}>{c}</option>)}</select><label className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300"><Coins size={13} className="text-amber-400" /><input type="number" min={0} step={10} value={form.prize_coins} onChange={e => setForm({ ...form, prize_coins: Number(e.target.value) })} className="w-full bg-transparent text-sm font-bold text-white focus:outline-none" /></label></div>
              <button className="mt-3 w-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 py-3 text-xs font-black text-slate-950">🏆 PRESENT AWARD</button>
            </form>
            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4"><h3 className="flex items-center gap-2 text-sm font-bold text-white"><Medal size={15} className="text-amber-400" /> HALL OF HONOURS</h3>{awards.length === 0 ? <p className="mt-2 text-xs text-slate-500">No awards presented yet.</p> : <div className="mt-2 space-y-2">{awards.map(a => (<div key={a.id} className="rounded-2xl bg-black/25 p-3"><p className="text-[13px] font-semibold text-white">🏆 {a.title}</p><p className="mt-0.5 text-[11px] text-slate-400">{a.recipient} · {fmt(a.prize_coins)} Royal Coins · {timeAgo(a.created_at)}</p></div>))}</div>}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- PUBLISHING CENTER ---------------- */
export function PublishingPage() {
  const [outputs, setOutputs] = useState<Output[]>([]); const [reviews, setReviews] = useState<Review[]>([]); const [companies, setCompanies] = useState<Company[]>([]);
  const [ownerToken, setOwnerToken] = useState('');
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState<number | null>(null);
  const load = async () => { setLoading(true); setErr(''); try { const [o, r, c] = await Promise.all([api('/api/outputs'), api('/api/reviews'), api('/api/companies')]); setOutputs(o); setReviews(r); setCompanies(c); } catch (e: unknown) { setErr(errorMessage(e)); } finally { setLoading(false); } };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- load() updates state after asynchronous API responses.
  useEffect(() => { void load(); }, []);
  const cName = (id: number) => companies.find(c => c.id === id)?.name || 'Company #' + id;
  const estimate = (o: Output) => Math.round(40 + o.likes * 2 + Math.floor(o.views / 5) + avgStars(reviews, o.id) * 15);
  const publish = async (o: Output) => { if (o.task_id && !ownerToken.trim()) { setNote('Owner token required to publish company deliverables.'); return; } setBusy(o.id); try { const r = await api('/api/outputs', { method: 'PUT', headers: ownerToken.trim() ? ({ Authorization: 'Bearer ' + ownerToken.trim() } as Record<string, string>) : ({} as Record<string, string>), body: JSON.stringify({ id: o.id, action: 'publish' }) }); setNote(`📢 “${o.title}” published in Autopolis! ${fmt(r.earning_coins)} simulated Royal Coins credited to ${cName(o.company_id)}'s Treasury.`); load(); } catch (e: unknown) { setNote('⚠ ' + errorMessage(e)); } finally { setBusy(null); } };
  const ready = outputs.filter(o => o.status !== 'published'); const done = outputs.filter(o => o.status === 'published');
  const Card = ({ o, pub }: { o: Output; pub?: boolean }) => { const avg = avgStars(reviews, o.id); return (<div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4"><div className="flex items-start gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500/12 text-xl">{TYPE_ICON[o.type] || '📦'}</span><div className="min-w-0 flex-1"><h3 className="text-[15px] font-bold leading-snug text-white">{o.title}</h3><p className="mt-0.5 text-[11px] text-slate-400">🏢 {cName(o.company_id)} · 👤 {o.agent_name}</p><p className="mt-1 flex flex-wrap items-center gap-x-2.5 text-[11px] text-slate-300"><Stars value={avg} />{avg ? avg.toFixed(1) + '★' : 'unreviewed'} · 👁 {fmt(o.views)} · ❤ {fmt(o.likes)}</p></div></div>{pub ? <p className="mt-3 flex items-center gap-1.5 rounded-xl bg-emerald-500/12 px-3 py-2 text-xs font-bold text-emerald-200"><Coins size={13} /> Earned {fmt(o.earning_coins)} Royal Coins → Treasury · {timeAgo(o.created_at)}</p> : (<div className="mt-3 flex items-center gap-2"><span className="text-[11px] text-slate-400">Estimated earning: <b className="text-amber-300">≈ {fmt(estimate(o))} coins</b></span><button disabled={busy === o.id || (!!o.task_id && (o.status !== 'reviewed' || !ownerToken.trim()))} onClick={() => publish(o)} title={o.task_id && o.status !== 'reviewed' ? 'Submit draft to Library and get a review first' : 'Publish reviewed output'} className="ml-auto flex items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 px-4 py-2.5 text-[11px] font-black text-slate-950 disabled:opacity-50"><Rocket size={13} /> {busy === o.id ? 'PUBLISHING…' : 'PUBLISH'}</button></div>)}</div>); };
  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <PageHead title="Publishing Center" sub="Publish reviewed library outputs to the city. Earnings use a disclosed simulated-economy formula — 40 base + 2 per like + 1 per 5 views + 15 per average star — credited instantly to the company Treasury and announced on Autopolis Social. Publishing here is in-city only; external platforms remain Not Connected." badge="live" />
      <FlowBar step={5} />
      {note && <p className="mb-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">{note}</p>}
      <div className="mb-3 rounded-2xl border border-white/10 bg-white/[0.02] p-3"><label className="block text-xs font-bold text-slate-300">Owner token · publish reviewed company deliverables<input type="password" value={ownerToken} onChange={e => setOwnerToken(e.target.value)} autoComplete="off" placeholder="Paste owner lifecycle token (not stored)" className="mt-2 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none" /></label></div>
      {loading ? <Spinner label="Loading the Publishing Center…" /> : err ? (isSetupError(err) ? <SetupRequired onRetry={load} /> : <ErrorBox message={err} onRetry={load} />) : (<>
        <h3 className="mb-2 text-sm font-bold text-white">READY TO PUBLISH ({ready.length})</h3>
        {ready.length === 0 ? <Empty>Nothing waiting. Deliver outputs in the <Link to="/library" className="text-amber-300 underline">Resource Library</Link> and get them reviewed.</Empty> : <div className="grid gap-3.5 md:grid-cols-2">{ready.map(o => <Card key={o.id} o={o} />)}</div>}
        <h3 className="mb-2 mt-6 text-sm font-bold text-white">PUBLISHED & EARNING ({done.length}) · total {fmt(done.reduce((s, o) => s + o.earning_coins, 0))} Royal Coins</h3>
        {done.length === 0 ? <Empty>Nothing published yet.</Empty> : <div className="grid gap-3.5 md:grid-cols-2">{done.map(o => <Card key={o.id} o={o} pub />)}</div>}
      </>)}
    </div>
  );
}

/* ---------------- TREASURY ---------------- */
export function TreasuryPage() {
  const [companies, setCompanies] = useState<Company[]>([]); const [txns, setTxns] = useState<Txn[]>([]);
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(''); const [filter, setFilter] = useState('All');
  const load = async () => { setLoading(true); setErr(''); try { const [c, t] = await Promise.all([api('/api/companies'), api('/api/treasury')]); setCompanies(c); setTxns(t); } catch (e: unknown) { setErr(errorMessage(e)); } finally { setLoading(false); } };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- load() updates state after asynchronous API responses.
  useEffect(() => { void load(); }, []);
  const total = companies.reduce((s, c) => s + c.balance_coins, 0);
  const shown = txns.filter(t => filter === 'All' || t.type === filter);
  const icon = (t: string) => t === 'award' ? '🏆' : t === 'publishing' ? '📢' : t === 'grant' ? '👑' : '🪙';
  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <PageHead title="Royal Treasury" sub="Every Royal Coin in the city economy, accounted for. This is a simulated in-city currency for company rewards — not real money, not crypto, and not connected to any payment provider." badge="sim" />
      <FlowBar step={6} />
      <div className="mb-4 rounded-3xl border border-teal-500/25 bg-teal-500/[0.05] p-4"><p className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">🏦 Royal Token Bank — daily city reserve <Badge kind="sim" /></p><div className="mt-2 grid grid-cols-2 gap-2 text-center lg:grid-cols-4"><div className="rounded-xl bg-black/25 p-2.5"><p className="font-display text-lg font-bold text-white">30,00,00,000</p><p className="text-[9px] font-black tracking-widest text-slate-400">DAILY MINT (30 CRORE)</p></div><div className="rounded-xl bg-black/25 p-2.5"><p className="font-display text-lg font-bold text-white">{fmt(companies.reduce((s, c) => s + c.daily_token_budget, 0))}</p><p className="text-[9px] font-black tracking-widest text-slate-400">ALLOCATED TO COMPANIES</p></div><div className="rounded-xl bg-black/25 p-2.5"><p className="font-display text-lg font-bold text-amber-300">{fmt(companies.reduce((s, c) => s + c.tokens_used_today, 0))}</p><p className="text-[9px] font-black tracking-widest text-slate-400">USED TODAY</p></div><div className="rounded-xl bg-black/25 p-2.5"><p className="font-display text-lg font-bold text-teal-300">{(300000000 - companies.reduce((s, c) => s + c.tokens_used_today, 0)).toLocaleString('en-IN')}</p><p className="text-[9px] font-black tracking-widest text-slate-400">UNUSED — STAYS IN BANK</p></div></div><p className="mt-2 text-[11px] text-slate-400">Unused tokens remain in the Bank (Royal Treasury building, Business & Finance District). Companies short on budget can <b className="text-teal-200">borrow 10,000 tokens</b> from the Companies page. All token figures are a simulated in-city budget system.</p></div>
      {loading ? <Spinner label="Opening the Treasury vault…" /> : err ? (isSetupError(err) ? <SetupRequired onRetry={load} /> : <ErrorBox message={err} onRetry={load} />) : (<>
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 sm:gap-3">
          <div className="rounded-3xl border border-amber-500/25 bg-amber-500/[0.06] p-4 text-center"><PiggyBank className="mx-auto text-amber-400" size={20} /><p className="font-display mt-1 text-3xl font-bold text-white">{fmt(total)}</p><p className="text-[10px] font-black tracking-widest text-slate-400">TOTAL ROYAL COINS</p></div>
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 text-center"><p className="font-display text-3xl font-bold text-white">{companies.length}</p><p className="text-[10px] font-black tracking-widest text-slate-400">COMPANIES</p></div>
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 text-center"><p className="font-display text-3xl font-bold text-emerald-300">+{fmt(txns.filter(t => t.type === 'publishing').reduce((s, t) => s + t.amount, 0))}</p><p className="text-[10px] font-black tracking-widest text-slate-400">FROM PUBLISHING</p></div>
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 text-center"><p className="font-display text-3xl font-bold text-amber-300">+{fmt(txns.filter(t => t.type === 'award').reduce((s, t) => s + t.amount, 0))}</p><p className="text-[10px] font-black tracking-widest text-slate-400">FROM AWARDS</p></div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-[360px_1fr]">
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4"><h3 className="flex items-center gap-2 text-sm font-bold text-white"><Building2 size={15} className="text-amber-400" /> COMPANY BALANCES</h3>{companies.length === 0 ? <p className="mt-2 text-xs text-slate-500">No companies yet.</p> : [...companies].sort((a, b) => b.balance_coins - a.balance_coins).map((c, i) => (<div key={c.id} className="mt-2 flex items-center gap-2.5 rounded-2xl bg-black/25 p-3"><span className="text-base">{i === 0 ? '🥇' : '🏢'}</span><span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-bold text-white">{c.name}</span><span className="block text-[10px] text-slate-500">⚡ {fmt(remaining(c))} tokens left today</span></span><span className="flex shrink-0 items-center gap-1 text-sm font-black text-amber-200"><Coins size={13} />{fmt(c.balance_coins)}</span></div>))}<Link to="/awards" className="mt-3 inline-block text-xs font-bold text-amber-300 underline">Full leaderboards →</Link></div>
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-bold text-white">TRANSACTION LEDGER</h3><Badge kind="live" /><div className="ml-auto flex gap-1.5">{['All', 'publishing', 'award', 'grant'].map(f => <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1.5 text-[11px] font-bold ${filter === f ? 'bg-amber-400 text-slate-950' : 'bg-white/5 text-slate-200'}`}>{f}</button>)}</div></div>
            {shown.length === 0 ? <p className="mt-3 text-sm text-slate-500">No transactions of this type yet. Publish an output or present an award to mint Treasury activity.</p> : <div className="mt-3 space-y-2">{shown.map(t => (<div key={t.id} className="flex items-start gap-3 rounded-2xl bg-black/25 p-3"><span className="text-lg">{icon(t.type)}</span><div className="min-w-0 flex-1"><p className="text-[13px] font-semibold text-white">{companies.find(c => c.id === t.company_id)?.name || 'Company #' + t.company_id} <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">· {t.type}</span></p><p className="text-xs leading-relaxed text-slate-400">{t.note}</p><p className="text-[10px] text-slate-600">{timeAgo(t.created_at)}</p></div><span className="shrink-0 text-sm font-black text-emerald-300">+{fmt(t.amount)} 🪙</span></div>))}</div>}
          </div>
        </div>
      </>)}
    </div>
  );
}
