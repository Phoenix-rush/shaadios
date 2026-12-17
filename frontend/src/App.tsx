import { useState, useEffect, useRef, useMemo } from 'react';
import type { FormEvent, ChangeEvent } from 'react';
import { createAuth } from './lib/auth';
import type { Identity } from './lib/auth';
import { createShaadiApi, ApiError, terminal } from './lib/shaadiosApi';
import type { Guest, VenueTable, Problem, Revision, Job, SolveRequest } from './lib/shaadiosApi';
import { copy, id, emptyProblem, removeGuest, removeTable, lateGuests, validateDraft, importGuests, diffPlans, csvCell } from './lib/problem';
import sample from './sample.json';
const cfg = { poolId: import.meta.env.VITE_COGNITO_USER_POOL_ID || '', clientId: import.meta.env.VITE_COGNITO_CLIENT_ID || '' };
const url = import.meta.env.VITE_API_URL || '';
const auth = createAuth(cfg);
const api = createShaadiApi(url, auth.accessToken);
const err = (e: unknown) => e instanceof Error ? e.message : String(e);
const isUuid = (s: string) => /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(s);
function freshSample(): Problem { return copy(sample as unknown as Problem); }
function Login({ onLogin }: {
    onLogin: (u: Identity) => void;
}) { const [username, U] = useState(''), [password, P] = useState(''), [busy, B] = useState(false), [error, E] = useState(''); async function submit(e: FormEvent) { e.preventDefault(); B(true); E(''); try {
    if (!cfg.poolId || !cfg.clientId || !url)
        throw new Error('Set the three VITE environment variables first.');
    onLogin(await auth.login(username.trim(), password));
}
catch (e) {
    E(err(e));
}
finally {
    P('');
    B(false);
} } return <main className="login"><section className="login-story"><Brand /><div className="eyebrow">THE WINTER WEDDING EDITION</div><h1>Make room<br />for <em>everyone.</em></h1><p>Thoughtful seating, warmer celebrations. Optimize hundreds of guest assignments and adapt to unexpected changes without starting over.</p><div className="login-art" aria-hidden="true">{Array.from({ length: 20 }, (_, i) => <span key={i} className={i % 5 === 0 ? 'gold' : ''}>{i + 1}</span>)}</div><small>Constraint optimization · AWS-backed workflows · Versioned plans</small></section><section className="login-form"><div className="eyebrow">PLANNER WORKSPACE</div><h2>Welcome back.</h2><p className="muted">Sign in with your provisioned Cognito account.</p><form onSubmit={submit}><label>Username<input autoComplete="username" value={username} onChange={e => U(e.target.value)} required/></label><label>Password<input autoComplete="current-password" type="password" value={password} onChange={e => P(e.target.value)} required/></label>{error && <div className="notice error" role="alert">{error}</div>}<button className="primary wide" disabled={busy}>{busy ? 'Signing in…' : 'Sign in to workspace'}</button></form><p className="small muted">Private planner access. No self-registration or guest data sharing.</p></section></main>; }
function Brand() { return <div className="brand"><span className="mark">✳</span><span>Shaadi<span className="brand-accent">OS</span><small>WINTER WEDDINGS</small></span></div>; }
function Stat({ label, value, detail }: {
    label: string;
    value: string | number;
    detail?: string;
}) { return <div className="stat"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>; }
function Floor({ revision, selected, onSelect, before }: {
    revision: Revision;
    selected: string;
    onSelect?: (t: string) => void;
    before?: Revision | null;
}) { const p = revision.problem, assign = revision.result?.assignments || {}, old = before?.result?.assignments || {}; const counts: Record<string, number> = {}, changed = new Set<string>(); for (const [g, t] of Object.entries(assign)) {
    counts[t] = (counts[t] || 0) + 1;
    if (before && old[g] !== t) {
        changed.add(t);
        if (old[g])
            changed.add(old[g]);
    }
} if (before)
    for (const [g, t] of Object.entries(old))
        if (!assign[g])
            changed.add(t); const groups = [p.tables.filter(t => t.heated), p.tables.filter(t => !t.heated)]; const height = Math.max(230, Math.ceil(Math.max(...groups.map(g => g.length)) / 5) * 78 + 100); return <div className="floor-scroll"><svg className="floor" viewBox={`0 0 840 ${height}`} role="group" aria-label="Interactive seating floor plan"><rect x="310" y="8" width="220" height="27" rx="6" fill="#654054"/><text x="420" y="26" fill="white" textAnchor="middle" fontSize="11" letterSpacing="2">WEDDING STAGE</text>{groups.map((tables, k) => <g key={k}><rect x={12 + k * 420} y="48" width="396" height={height - 82} rx="15" fill={k ? '#eef2f4' : '#fbefda'} stroke={k ? '#d7e1e8' : '#ead4af'}/><text x={210 + k * 420} y="69" textAnchor="middle" fontSize="12" fontWeight="700" fill={k ? '#617a89' : '#9b6928'}>{k ? 'NORMAL ZONE' : 'HEATED ZONE'}</text>{tables.map((t, i) => { const x = 55 + k * 420 + (i % 5) * 77, y = 112 + Math.floor(i / 5) * 78; const active = t.active !== false; return <g key={t.id} tabIndex={onSelect ? 0 : undefined} role={onSelect ? "button" : undefined} aria-label={`${t.id}: ${counts[t.id] || 0} of ${t.capacity} guests${t.accessible ? ', accessible' : ''}${active ? '' : ', closed'}`} aria-pressed={onSelect ? selected === t.id : undefined} onClick={onSelect ? () => onSelect(t.id) : undefined} onKeyDown={e => { if (onSelect && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    onSelect(t.id);
} }} className="table-node"><title>{t.label || t.id} · {counts[t.id] || 0}/{t.capacity}{t.accessible ? ' · Accessible' : ''}</title>{Array.from({ length: Math.min(t.capacity, 10) }, (_, j) => { const a = j * 2 * Math.PI / Math.min(t.capacity, 10); return <circle key={j} cx={x + 27 * Math.cos(a)} cy={y + 27 * Math.sin(a)} r="3" fill={active ? '#b4a797' : '#d6d6d6'}/>; })}<circle cx={x} cy={y} r="20" fill={!active ? '#dfdfe1' : changed.has(t.id) ? '#e5b568' : k ? '#d8e5eb' : '#efd6a4'} stroke={selected === t.id ? '#573448' : changed.has(t.id) ? '#a86b19' : '#b5a99c'} strokeWidth={selected === t.id ? 3 : 1.1}/><text x={x} y={y - 2} fontSize="10" fontWeight="700" textAnchor="middle" fill="#3d3437">{t.id.length > 7 ? t.id.slice(0, 6) + '…' : t.id}</text><text x={x} y={y + 10} fontSize="8" textAnchor="middle" fill="#493f40">{active ? `${counts[t.id] || 0}/${t.capacity}` : 'closed'}</text>{t.accessible && <text x={x + 22} y={y - 19} fontSize="10" fill="#316f89">♿</text>}</g>; })}</g>)}<text x="420" y={height - 10} textAnchor="middle" fontSize="10" fill="#81716e" letterSpacing="2">ENTRANCE</text></svg></div>; }
function GuestEditor({ p, set }: {
    p: Problem;
    set: (p: Problem) => void;
}) { const [q, Q] = useState(''), [page, Page] = useState(0); const filtered = p.guests.filter(g => `${g.id} ${g.name || ''}`.toLowerCase().includes(q.toLowerCase())); const max = Math.max(0, Math.ceil(filtered.length / 12) - 1), current = Math.min(page, max); function update(g: Guest, patch: Partial<Guest>) { set({ ...p, guests: p.guests.map(x => x.id === g.id ? { ...x, ...patch } : x) }); } async function file(e: ChangeEvent<HTMLInputElement>) { const f = e.target.files?.[0]; e.target.value = ''; if (!f)
    return; try {
    if (f.size > 512 * 1024)
        throw new Error('CSV exceeds 512 KiB.');
    const guests = importGuests(await f.text());
    if (!window.confirm('Replace the guest list and clear its pair and lock constraints?'))
        return;
    set({ ...p, guests, together: [], apart: [], locked: {} });
    Q('');
    Page(0);
}
catch (e) {
    window.alert(err(e));
} } return <section className="panel"><div className="section-head"><div><h2>Guest list</h2><p className="muted">Manage individual comfort and access requirements.</p></div><div className="actions"><label className="button file">Import CSV<input type="file" accept=".csv,text/csv" onChange={file}/></label><button disabled={p.guests.length >= 500} onClick={() => { const g = id('G', p.guests.map(x => x.id)); set({ ...p, guests: [{ id: g, name: 'New guest' }, ...p.guests] }); Q(''); Page(0); }}>+ Guest</button></div></div><input aria-label="Search guests" placeholder="Search name or ID" value={q} onChange={e => { Q(e.target.value); Page(0); }}/><div className="scroll"><table><thead><tr><th>ID / name</th><th>Warm required</th><th>Warm preferred</th><th>Wheelchair</th><th /></tr></thead><tbody>{filtered.slice(current * 12, current * 12 + 12).map(g => <tr key={g.id}><td><small>{g.id}</small><input aria-label={`Name ${g.id}`} value={g.name || ''} onChange={e => update(g, { name: e.target.value })} maxLength={100}/></td>{(['requiresWarm', 'prefersWarm', 'requiresWheelchair'] as const).map(k => <td key={k}><input aria-label={`${g.id} ${k}`} type="checkbox" checked={!!g[k]} onChange={e => update(g, { [k]: e.target.checked })}/></td>)}<td><button className="danger-text" disabled={p.guests.length === 1} onClick={() => set(removeGuest(p, g.id))}>Remove</button></td></tr>)}</tbody></table></div><div className="pager"><span>{filtered.length} guests · Page {current + 1}/{max + 1}</span><button disabled={!current} onClick={() => Page(current - 1)}>Previous</button><button disabled={current === max} onClick={() => Page(current + 1)}>Next</button></div><p className="small muted">CSV columns: id, name, requiresWarm, prefersWarm, requiresWheelchair (true/false).</p></section>; }
function TableEditor({ p, set }: {
    p: Problem;
    set: (p: Problem) => void;
}) { function update(t: VenueTable, patch: Partial<VenueTable>) { set({ ...p, tables: p.tables.map(x => x.id === t.id ? { ...x, ...patch } : x) }); } return <section className="panel"><div className="section-head"><div><h2>Venue tables</h2><p className="muted">Heating and wheelchair access are planner-defined.</p></div><button disabled={p.tables.length >= 80} onClick={() => set({ ...p, tables: [{ id: id('T', p.tables.map(x => x.id)), capacity: 10, heated: false, accessible: false, wheelchairSlots: 0, active: true }, ...p.tables] })}>+ Table</button></div><div className="scroll"><table><thead><tr><th>Table</th><th>Capacity</th><th>Heated</th><th>Accessible</th><th>Wheelchair slots</th><th>Open</th><th /></tr></thead><tbody>{p.tables.map(t => <tr key={t.id}><td>{t.id}</td><td><input aria-label={`${t.id} capacity`} type="number" min={1} max={50} value={t.capacity} onChange={e => { const n = Math.max(1, Math.min(50, Math.trunc(Number(e.target.value) || 1))); update(t, { capacity: n, wheelchairSlots: Math.min(n, t.wheelchairSlots || 0) }); }}/></td><td><input aria-label={`${t.id} heated`} type="checkbox" checked={!!t.heated} onChange={e => update(t, { heated: e.target.checked })}/></td><td><input aria-label={`${t.id} accessible`} type="checkbox" checked={!!t.accessible} onChange={e => update(t, { accessible: e.target.checked, wheelchairSlots: e.target.checked ? Math.min(t.capacity, 2) : 0 })}/></td><td><input aria-label={`${t.id} wheelchair slots`} type="number" min={0} max={t.capacity} disabled={!t.accessible} value={t.wheelchairSlots || 0} onChange={e => update(t, { wheelchairSlots: Math.max(0, Math.min(t.capacity, Math.trunc(Number(e.target.value) || 0))) })}/></td><td><input aria-label={`${t.id} open`} type="checkbox" checked={t.active !== false} onChange={e => update(t, { active: e.target.checked })}/></td><td><button disabled={p.tables.length === 1} className="danger-text" onClick={() => set(removeTable(p, t.id))}>Remove</button></td></tr>)}</tbody></table></div></section>; }
function Constraints({ p, set }: {
    p: Problem;
    set: (p: Problem) => void;
}) { const [a, A] = useState(''), [b, B] = useState(''), [type, T] = useState<'apart' | 'together' | 'locked'>('apart'); const choices = type === 'locked' ? p.tables : p.guests; const ok = p.guests.some(g => g.id === a) && choices.some(g => g.id === b) && (type === 'locked' || a !== b); function add() { if (!ok)
    return; if (type === 'locked') {
    set({ ...p, locked: { ...p.locked, [a]: b } });
    return;
} const pair: [
    string,
    string
] = [a, b]; if (!(p[type] || []).some(x => x.includes(a) && x.includes(b)))
    set({ ...p, [type]: [...(p[type] || []), pair] }); } return <section className="panel"><h2>Hard seating constraints</h2><p className="muted">These cannot be relaxed automatically. Locks are explicit planner decisions.</p><div className="form-grid"><label>Rule<select value={type} onChange={e => { T(e.target.value as typeof type); B(''); }}><option value="apart">Keep apart</option><option value="together">Keep together</option><option value="locked">Lock to table</option></select></label><label>Guest<select value={a} onChange={e => A(e.target.value)}><option value="">Choose guest</option>{p.guests.map(g => <option key={g.id} value={g.id}>{g.name || g.id} ({g.id})</option>)}</select></label><label>{type === 'locked' ? 'Table' : 'Other guest'}<select value={b} onChange={e => B(e.target.value)}><option value="">Choose</option>{choices.map(g => <option key={g.id} value={g.id}>{g.id}</option>)}</select></label><button disabled={!ok} onClick={add}>Add rule</button></div><div className="rule-list">{(['apart', 'together'] as const).flatMap(k => (p[k] || []).map(([x, y], i) => <div key={`${k}-${i}`}><span><b>{k === 'apart' ? 'Separate' : 'Together'}</b> {x} · {y}</span><button onClick={() => set({ ...p, [k]: (p[k] || []).filter((_, j) => i !== j) })}>Remove</button></div>))}{Object.entries(p.locked || {}).map(([g, t]) => <div key={g}><span><b>Locked</b> {g} → {t}</span><button onClick={() => { const locked = { ...p.locked }; delete locked[g]; set({ ...p, locked }); }}>Remove</button></div>)}</div></section>; }
function exportPlan(r: Revision) { const a = r.result?.assignments || {}; const csv = ['id,name,table', ...r.problem.guests.map(g => [g.id, g.name, a[g.id]].map(csvCell).join(','))].join('\r\n'); const u = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); const l = document.createElement('a'); l.href = u; l.download = `shaadios-plan-v${r.version}.csv`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
function Workspace({ user, onLogout }: {
    user: Identity;
    onLogout: () => void;
}) { const [rev, R] = useState<Revision | null>(null), [draft, D] = useState<Problem>(emptyProblem), [before, Before] = useState<Revision | null>(null), [job, J] = useState<Job | null>(null), [pending, Pending] = useState<{
    eventId: string;
    request: SolveRequest;
} | null>(null), [creation, Creation] = useState<{
    eventId: string;
    problem: Problem;
} | null>(null), [eventInput, EI] = useState(''), [jobInput, JI] = useState(''), [busy, B] = useState(false), [message, M] = useState(''), [error, E] = useState(''), [tab, Tab] = useState('Plan'), [selected, S] = useState(''), [heater, H] = useState(''), [historyVersion, HV] = useState(0), [history, History] = useState<Revision | null>(null), [compare, Compare] = useState(false), [mustReload, MustReload] = useState(false); const ctl = useRef<AbortController | null>(null); const alive = useRef(true); useEffect(() => () => { alive.current = false; ctl.current?.abort(); }, []); const key = `shaadios:event:${user.sub}`; const saved = useMemo(() => { try {
    return localStorage.getItem(key) || '';
}
catch {
    return '';
} }, [key]); const dirty = !!rev && JSON.stringify(draft) !== JSON.stringify(rev.problem); const pendingJob = !!job && !terminal.has(job.status); const locked = busy || !!pending || !!creation || pendingJob; function setDraft(p: Problem) { D(p); M('Draft updated. Published seating is unchanged.'); } function sync(r: Revision) { MustReload(false); R(r); D(copy(r.problem)); EI(r.eventId); S(''); History(null); HV(Math.max(0, r.version - 1)); try {
    localStorage.setItem(key, r.eventId);
}
catch { /* optional */ } } async function run(f: () => Promise<void>) { B(true); E(''); M(''); try {
    await f();
}
catch (e) {
    if (alive.current)
        E(err(e));
}
finally {
    if (alive.current)
        B(false);
} } async function read(id: string, withPrior = true) { const r = await api.read(id); if (!alive.current)
    return; sync(r); Before(null); if (withPrior && r.version > 1) {
    try {
        const p = await api.readPlan(id, r.version - 1);
        if (alive.current)
            Before(p);
    }
    catch { /* current plan remains available */ }
} } async function openEvent(id: string) { if (dirty && !window.confirm('Discard the current local draft?'))
    return; if (!isUuid(id))
    throw new Error('Enter a valid event UUID.'); await read(id); J(null); Pending(null); Creation(null); try {
    JI(localStorage.getItem(`${key}:job:${id}`) || '');
}
catch {
    JI('');
} } async function create(p: Problem) { validateDraft(p); const req = { eventId: crypto.randomUUID(), problem: copy(p) }; Creation(req); await finishCreate(req); } async function finishCreate(req: {
    eventId: string;
    problem: Problem;
}) { try {
    await api.create(req.eventId, req.problem);
    await read(req.eventId);
    Creation(null);
    J(null);
    Pending(null);
    M('Wedding created. Generate the first seating plan.');
    Tab('Plan');
}
catch (e) {
    if (e instanceof ApiError && [400, 409, 413].includes(e.status))
        Creation(null);
    throw e;
} } async function follow(first: Job) { J(first); JI(first.jobId); ctl.current?.abort(); const c = new AbortController(); ctl.current = c; const done = await api.wait(first, j => { if (alive.current)
    J(j); }, c.signal); if (!alive.current)
    return; J(done); Pending(null); if (done.status === 'SUCCEEDED') {
    const latest = await api.read(done.eventId);
    let prior: Revision | null = null;
    try {
        if (latest.version > 1)
            prior = await api.readPlan(latest.eventId, latest.version - 1);
    }
    catch { /* comparison optional */ }
    if (!alive.current)
        return;
    sync(latest);
    Before(prior);
    M(`Job published version ${done.planVersion ?? latest.version}. Showing latest version ${latest.version}.`);
    Tab('Plan');
}
else {
    if (done.status === 'STALE')
        MustReload(true);
    E(done.status === 'STALE' ? 'Another job published first. Reload latest before re-submitting.' : `${done.status}: ${done.result?.message || done.failureCode || 'No valid candidate was published.'} The last published plan remains unchanged.`);
} } async function submit(req: {
    eventId: string;
    request: SolveRequest;
}) { if (job?.jobId !== req.request.jobId)
    J(null); Pending(req); try {
    localStorage.setItem(`${key}:job:${req.eventId}`, req.request.jobId);
}
catch { /* optional */ } try {
    const j = await api.submit(req.eventId, req.request);
    await follow(j);
}
catch (e) {
    if (e instanceof ApiError && [400, 409, 413].includes(e.status))
        Pending(null);
    if (e instanceof ApiError && e.status === 409)
        MustReload(true);
    throw e;
} } function solve() { return run(async () => { if (!rev)
    throw new Error('Create a wedding first.'); if (mustReload)
    throw new Error('Reload the latest event before submitting a new job.'); validateDraft(draft); await submit({ eventId: rev.eventId, request: { jobId: crypto.randomUUID(), expectedVersion: rev.version, problem: copy(draft) } }); }); } function reload() { if (rev && (!dirty || window.confirm('Discard local draft and load published state?')))
    void run(async () => { await read(rev.eventId); J(null); Pending(null); M('Latest published version loaded.'); }); } function resume() { void run(async () => { if (!rev || !isUuid(jobInput))
    throw new Error('Enter a valid job UUID.'); await follow(await api.job(rev.eventId, jobInput)); }); } const result = rev?.result, m = result?.metrics; const shown = rev || { eventId: '', version: 0, problem: draft, result: null }; const table = shown.problem.tables.find(t => t.id === selected); const assignments = result?.assignments || {}; const tableGuests = shown.problem.guests.filter(g => assignments[g.id] === selected); const changedIds = new Set(m?.movedGuestIds || []); const diff = rev && before ? diffPlans(before, rev) : []; const heating = rev ? draft.tables.filter(t => t.heated && t.active !== false) : []; return <div className="shell"><header><Brand /><div className="header-right"><span className="connection"><i /> AWS workspace</span><span className="user">{user.username}</span><button onClick={onLogout}>Sign out</button></div></header><main className="workspace"><div className="hero"><div><div className="eyebrow">YOUR PLANNING STUDIO</div><h1>Winter wedding <em>seating.</em></h1><p>Balance guest comfort, hard constraints and last-minute changes.</p></div><div className="actions"><button disabled={locked} onClick={() => void run(async () => { if (rev && !window.confirm('Create a separate sample wedding?'))
    return; await create(freshSample()); })}>Load 400-guest sample</button><button disabled={locked} onClick={() => void run(async () => { if (rev && !window.confirm('Create a separate wedding?'))
    return; await create(emptyProblem()); })}>New wedding</button></div></div><section className="eventbar"><label>Event ID<input value={eventInput} onChange={e => EI(e.target.value)} placeholder="Existing event UUID" disabled={locked}/></label><button disabled={locked || !eventInput} onClick={() => void run(() => openEvent(eventInput.trim()))}>Open</button>{saved && <button disabled={locked} onClick={() => void run(() => openEvent(saved))}>Recent wedding</button>}{rev && <button disabled={locked} onClick={reload}>Reload latest</button>}<span className="version">{rev ? `Published v${rev.version}` : 'No event selected'}{dirty ? ' · Draft edited' : ''}</span></section>{error && <div className="notice error" role="alert">{error}</div>}{message && <div className="notice" role="status">{message}</div>}{(job || pending || creation) && <section className="jobbar" aria-live="polite"><div><b>{creation ? 'Event creation' : `Optimization · ${job?.status || 'Submission pending'}`}</b><small>{job?.jobId || pending?.request.jobId || creation?.eventId}</small></div>{busy && <span className="spinner"/>}{!busy && creation && <button onClick={() => void run(() => finishCreate(creation))}>Retry same creation</button>}{!busy && pending && <button onClick={() => void run(() => submit(pending))}>Retry same request</button>}{!busy && pendingJob && <button onClick={resume}>Resume polling</button>}{!busy && (pending || creation || pendingJob) && <button onClick={() => { if (window.confirm('Stop tracking locally? The server job may still publish. Open or reload the event before making another change.')) {
    Pending(null);
    Creation(null);
    J(null);
    MustReload(true);
    M('Tracking stopped locally; reload event before submitting.');
} }}>Stop tracking</button>}</section>}<div className="stats"><Stat label="Published guests" value={Object.keys(assignments).length} detail={rev ? `${rev.problem.guests.length} in published input` : 'Create an event'}/><Stat label="Existing guests preserved" value={m?.existingGuests ? `${(100 * (m.existingGuests - (m.movedGuests || 0)) / m.existingGuests).toFixed(2)}%` : '—'} detail={m?.existingGuests ? `${m.movedGuests || 0} moved of ${m.existingGuests}` : 'After a re-solve'}/><Stat label="Hard violations" value={result?.accepted ? (result.violations?.length ?? '—') : '—'} detail={result?.status || 'No validated result'}/><Stat label="Solver time" value={result?.solveTimeMs != null ? `${(result.solveTimeMs / 1000).toFixed(2)} s` : '—'} detail="Excludes network and cold start"/></div><nav className="tabs" aria-label="Workspace sections">{['Plan', 'Guests', 'Tables', 'Constraints', 'History'].map(t => <button key={t} className={tab === t ? 'active' : ''} aria-current={tab === t ? 'page' : undefined} onClick={() => Tab(t)}>{t}</button>)}</nav>{!rev ? <section className="panel empty"><h2>Start with a wedding.</h2><p>Load the reproducible synthetic sample or create a new event. Both are stored in your live AWS workspace; no mock assignments are shown.</p></section> : <>{tab === 'Plan' && <><div className="plan-grid"><section className="panel"><div className="section-head"><div><h2>Published floor plan</h2><p className="muted">Version {rev.version} · select any table to inspect guests.</p></div><button disabled={!result?.accepted} onClick={() => exportPlan(rev)}>Export CSV</button></div><Floor revision={shown} selected={selected} onSelect={S} before={before}/><div className="legend"><span>● Heated zone</span><span>● Normal zone</span><span>● Changed table</span><span>♿ Accessible</span></div></section><section className="panel inspector"><h2>{table ? table.label || table.id : 'Table inspector'}</h2>{table ? <><p>{tableGuests.length}/{table.capacity} guests · {table.heated ? 'Heated' : 'Normal'} · {table.accessible ? `${table.wheelchairSlots || 0} wheelchair slots` : 'Not marked accessible'}</p><button disabled={locked || !draft.tables.some(t => t.id === table.id && t.active !== false)} onClick={() => { setDraft({ ...draft, tables: draft.tables.map(t => t.id === table.id ? { ...t, active: false } : t) }); }}>Close this table in draft</button><div className="guest-list">{tableGuests.map(g => <div key={g.id}><b>{g.name || g.id}</b><small>{g.id} {changedIds.has(g.id) ? '· Moved' : ''}</small><small>{g.requiresWarm ? 'Warm required · ' : ''}{g.requiresWheelchair ? 'Wheelchair · ' : ''}{g.prefersWarm ? (table.heated ? 'Warm preference met' : 'Warm preference unmet') : ''}</small>{shown.problem.locked?.[g.id] === table.id && <small>Locked assignment</small>}</div>)}</div></> : <p className="muted">Choose a table to see its assigned guests and satisfied requirements.</p>}</section></div><section className="panel"><div className="section-head"><div><h2>Last-minute changes</h2><p className="muted">Changes apply to a draft, not the published seating.</p></div><button className="primary" disabled={locked || mustReload} onClick={() => void solve()}>{busy ? 'Working…' : result ? 'Re-optimize draft' : 'Generate seating'}</button></div><fieldset disabled={locked}><div className="actions"><button onClick={() => { try {
    setDraft(lateGuests(draft));
}
catch (e) {
    E(err(e));
} }}>+ 8 late RSVPs</button><select aria-label="Heater to disable" value={heater} onChange={e => H(e.target.value)}><option value="">Choose heated table</option>{heating.map(t => <option value={t.id} key={t.id}>{t.id}</option>)}</select><button disabled={!heating.some(t => t.id === heater)} onClick={() => { setDraft({ ...draft, tables: draft.tables.map(t => t.id === heater ? { ...t, heated: false } : t) }); H(''); }}>Disable heater</button><button disabled={!dirty} onClick={() => { D(copy(rev.problem)); M('Draft reset to published input.'); }}>Reset draft</button></div></fieldset><p className="small muted">Draft: {draft.guests.length} guests · {draft.tables.filter(t => t.active !== false).length} open tables · {draft.tables.filter(t => t.heated && t.active !== false).length} heated tables</p>{result && <p className="small">Warm preferences met: {m?.warmPreferencesSatisfied ?? '—'}/{m?.warmPreferencesTotal ?? '—'} · {result.minimumMovesProven ? 'Minimum moves proven for this re-solve' : result.status === 'FEASIBLE' ? 'Feasible candidate; optimality not proven' : 'Initial or optimal allocation'}</p>}</section>{before && <section className="panel"><div className="section-head"><div><h2>Before & after</h2><p className="muted">Actual persisted plans v{before.version} → v{rev.version}</p></div><button onClick={() => Compare(!compare)}>{compare ? 'Hide comparison' : 'Compare plans'}</button></div><div className="stats compact"><Stat label="Retained" value={diff.filter(g => g.kind === 'retained').length}/><Stat label="Moved" value={diff.filter(g => g.kind === 'moved').length}/><Stat label="New" value={diff.filter(g => g.kind === 'new').length}/><Stat label="Removed" value={Object.keys(before.result?.assignments || {}).filter(g => !assignments[g]).length}/></div>{compare && <><div className="compare"><div><h3>Before · v{before.version}</h3><Floor revision={before} selected=""/></div><div><h3>After · v{rev.version}</h3><Floor revision={rev} selected={selected} onSelect={S} before={before}/></div></div><div className="scroll"><table><thead><tr><th>Guest</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody>{diff.filter(g => g.kind !== 'retained').map(g => <tr key={g.id}><td>{g.id}</td><td>{g.from || '—'}</td><td>{g.to}</td><td>{g.kind}</td></tr>)}</tbody></table></div></>}</section>}</>}{tab === 'Guests' && <fieldset disabled={locked}><GuestEditor p={draft} set={setDraft}/></fieldset>}{tab === 'Tables' && <fieldset disabled={locked}><TableEditor p={draft} set={setDraft}/></fieldset>}{tab === 'Constraints' && <fieldset disabled={locked}><Constraints p={draft} set={setDraft}/></fieldset>}{tab === 'History' && <section className="panel"><h2>Immutable plan history</h2><div className="actions"><input aria-label="Plan version" type="number" min={0} max={rev.version} value={historyVersion} onChange={e => HV(Number(e.target.value))}/><button disabled={busy || !Number.isInteger(historyVersion) || historyVersion < 0 || historyVersion > rev.version} onClick={() => void run(async () => History(await api.readPlan(rev.eventId, historyVersion)))}>Read version</button></div>{history && <><p>Version {history.version} · {Object.keys(history.result?.assignments || {}).length} assigned guests</p><Floor revision={history} selected={selected} onSelect={S}/><button disabled={!history.result?.accepted} onClick={() => exportPlan(history)}>Export this version</button></>}</section>}<section className="panel recovery"><h3>Job recovery</h3><p className="small muted">If polling was interrupted, paste the original job ID. A retry of a pending request keeps the same ID and payload. Resuming a job does not submit another solve.</p><div className="actions"><input aria-label="Job ID" placeholder="Job UUID" value={jobInput} onChange={e => JI(e.target.value)} disabled={busy}/><button disabled={busy || !jobInput} onClick={resume}>Resume job</button></div></section></>}</main><footer>ShaadiOS · CP-SAT + independent validation · AWS-backed planner · Table-level seating, not individual chairs</footer></div>; }
export default function App() { const [user, U] = useState<Identity | null>(null); return user ? <Workspace key={user.sub} user={user} onLogout={() => { auth.logout(); U(null); }}/> : <Login onLogin={U}/>; }
