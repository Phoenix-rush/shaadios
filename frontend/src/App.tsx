import { useState, useEffect, useRef, useMemo } from 'react';
import { Landing, accountMode } from './Landing';
import { AccountForm } from './AccountForm';
import type { ChangeEvent } from 'react';
import { createAuth } from './lib/auth';
import type { Identity } from './lib/auth';
import { createShaadiApi, ApiError, terminal } from './lib/shaadiosApi';
import type { Guest, VenueTable, Problem, Revision, Job, SolveRequest } from './lib/shaadiosApi';
import { copy, id, emptyProblem, removeGuest, removeTable, lateGuests, validateDraft, importGuests, diffPlans, csvCell } from './lib/problem';
import sample from './sample.json';

const cfg = {
  poolId: import.meta.env.VITE_COGNITO_USER_POOL_ID || '',
  clientId: import.meta.env.VITE_COGNITO_CLIENT_ID || '',
};
const url = import.meta.env.VITE_API_URL || '';
const auth = createAuth(cfg);
const api = createShaadiApi(url, auth.accessToken);
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isUuid = (s: string) => /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(s);

function freshSample(): Problem {
  return copy(sample as unknown as Problem);
}

function Login({ mode, onLogin }: { mode: 'login' | 'signup'; onLogin: (u: Identity) => void }) {
  return (
    <main className="login">
      <section className="login-story">
        <a href="#top" className="account-home">← Back to home</a>
        <Brand />
        <div className="eyebrow">THE WINTER WEDDING EDITION</div>
        <h1>
          Make room
          <br />
          for <em>everyone.</em>
        </h1>
        <p>
          Thoughtful seating, warmer celebrations. Optimize hundreds of guest assignments and adapt to unexpected changes without starting over.
        </p>
        <div className="login-art" aria-hidden="true">
          {Array.from({ length: 20 }, (_, i) => (
            <span key={i} className={i % 5 === 0 ? 'gold' : ''}>
              {i + 1}
            </span>
          ))}
        </div>
        <small>Constraint optimization · AWS-backed workflows · Versioned plans</small>
      </section>
      <AccountForm initialMode={mode} auth={auth} configured={Boolean(cfg.poolId && cfg.clientId && url)} onLogin={onLogin} />
    </main>
  );
}

function Brand() {
  return (
    <div className="brand">
      <span className="mark" aria-hidden="true">✳</span>
      <span>
        Shaadi<span className="brand-accent">OS</span>
        <small>WINTER WEDDINGS</small>
      </span>
    </div>
  );
}

function Stat({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string | number;
  detail?: string;
  tone?: 'good' | 'warn';
}) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ''}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}

function Floor({
  revision,
  selected,
  onSelect,
  before,
}: {
  revision: Revision;
  selected: string;
  onSelect?: (t: string) => void;
  before?: Revision | null;
}) {
  const p = revision.problem;
  const assign = revision.result?.assignments || {};
  const old = before?.result?.assignments || {};
  const oldTables = new Map((before?.problem.tables || []).map(t => [t.id, t]));

  const counts: Record<string, number> = {};
  const movedTables = new Set<string>();
  const newGuestTables = new Set<string>();

  for (const [g, t] of Object.entries(assign)) {
    counts[t] = (counts[t] || 0) + 1;
    if (before) {
      if (!old[g]) {
        newGuestTables.add(t);
      } else if (old[g] !== t) {
        movedTables.add(t);
        movedTables.add(old[g]);
      }
    }
  }
  if (before) {
    for (const [g, t] of Object.entries(old)) {
      if (!assign[g]) {
        movedTables.add(t);
      }
    }
  }

  // Fixed coordinate grid by stable table array order so disabling a heater NEVER teleports tables across zones.
  const cols = 10;
  const rows = Math.max(1, Math.ceil(p.tables.length / cols));
  const width = 860;
  const rowStep = 76;
  const topOffset = 52;
  const height = topOffset + rows * rowStep + 28;

  return (
    <div className="floor-scroll">
      <svg
        className="floor"
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label="Interactive seating floor plan with fixed table coordinates"
      >
        <rect x="16" y="42" width={width - 32} height={height - 64} rx="14" fill="#fbf7ef" stroke="#e4dbd0" />
        <rect x="305" y="6" width="250" height="24" rx="6" fill="#654054" />
        <text x={width / 2} y="22" fill="white" textAnchor="middle" fontSize="10.5" fontWeight="700" letterSpacing="2">
          WEDDING STAGE · PAVILION
        </text>
        {p.tables.map((t, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = 60 + col * 82;
          const y = topOffset + 38 + row * rowStep;
          const active = t.active !== false;
          const hasMoved = movedTables.has(t.id);
          const hasNew = newGuestTables.has(t.id);
          const prevTable = oldTables.get(t.id);
          const heaterLost = !!(before && prevTable?.heated && !t.heated);

          const fill = !active
            ? '#dfdfe1'
            : t.heated
              ? '#efd6a4'
              : '#dce6ed';
          const stroke =
            selected === t.id
              ? '#573448'
              : heaterLost
                ? '#a0443b'
                : hasMoved
                  ? '#8B5CF6'
                  : hasNew
                    ? '#2d6e58'
                    : '#b5a99c';
          const strokeWidth = selected === t.id ? 3.2 : heaterLost || hasMoved || hasNew ? 2.4 : 1.1;

          return (
            <g
              key={t.id}
              tabIndex={onSelect ? 0 : undefined}
              role={onSelect ? 'button' : undefined}
              aria-label={`${t.id}: ${counts[t.id] || 0} of ${t.capacity} guests, ${t.heated ? 'heated' : 'normal'}${t.accessible ? ', accessible' : ''}${heaterLost ? ', heater disabled' : ''}${hasMoved ? ', moved guests' : ''}${hasNew ? ', new RSVPs' : ''}${active ? '' : ', closed'}`}
              aria-pressed={onSelect ? selected === t.id : undefined}
              onClick={onSelect ? () => onSelect(t.id) : undefined}
              onKeyDown={e => {
                if (onSelect && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onSelect(t.id);
                }
              }}
              className="table-node"
            >
              <title>
                {t.label || t.id} · {counts[t.id] || 0}/{t.capacity}
                {t.heated ? ' · Heated' : ' · Normal'}
                {heaterLost ? ' · Heater OFF' : ''}
                {t.accessible ? ' · Accessible' : ''}
                {hasMoved ? ' · Moved guest(s)' : ''}
                {hasNew ? ' · New RSVP(s)' : ''}
              </title>
              {Array.from({ length: Math.min(t.capacity, 10) }, (_, j) => {
                const a = (j * 2 * Math.PI) / Math.min(t.capacity, 10);
                return (
                  <circle
                    key={j}
                    cx={x + 26 * Math.cos(a)}
                    cy={y + 26 * Math.sin(a)}
                    r="2.8"
                    fill={active ? '#b4a797' : '#d6d6d6'}
                  />
                );
              })}
              <circle
                cx={x}
                cy={y}
                r="20"
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeDasharray={heaterLost || !active ? '4 2' : undefined}
              />
              {hasMoved && (heaterLost || selected === t.id) && (
                <circle cx={x} cy={y} r="23.5" fill="none" stroke="#8B5CF6" strokeWidth="2.2" />
              )}
              <text x={x} y={y - 2} fontSize="10" fontWeight="700" textAnchor="middle" fill="#3d3437">
                {t.id.length > 7 ? t.id.slice(0, 6) + '…' : t.id}
              </text>
              <text x={x} y={y + 10} fontSize="8" textAnchor="middle" fill="#493f40">
                {active ? `${counts[t.id] || 0}/${t.capacity}` : 'closed'}
              </text>
              {t.heated && active && (
                <circle cx={x - 19} cy={y - 18} r="5.5" fill="#c77b24" stroke="#fff" strokeWidth="1" />
              )}
              {heaterLost && (
                <g aria-hidden="true">
                  <rect x={x - 28} y={y - 26} width="24" height="12" rx="3" fill="#a0443b" />
                  <text x={x - 16} y={y - 17} fontSize="7" fontWeight="700" textAnchor="middle" fill="#fff">
                    OFF
                  </text>
                </g>
              )}
              {t.accessible && (
                <text x={x + 21} y={y - 17} fontSize="10" fill="#316f89">
                  ♿
                </text>
              )}
              {hasMoved && (
                <g aria-hidden="true">
                  <circle cx={x - 19} cy={y + 18} r="6.5" fill="#8B5CF6" stroke="#fff" strokeWidth="1.2" />
                  <text x={x - 19} y={y + 20.8} fontSize="8" fontWeight="800" textAnchor="middle" fill="#fff">
                    M
                  </text>
                </g>
              )}
              {hasNew && (
                <g aria-hidden="true">
                  <circle cx={x + 19} cy={y + 18} r="6.5" fill="#2d6e58" stroke="#fff" strokeWidth="1.2" />
                  <text x={x + 19} y={y + 21} fontSize="9.5" fontWeight="800" textAnchor="middle" fill="#fff">
                    +
                  </text>
                </g>
              )}
            </g>
          );
        })}
        <text x={width / 2} y={height - 7} textAnchor="middle" fontSize="9.5" fill="#81716e" letterSpacing="2">
          MAIN ENTRANCE · FIXED VENUE COORDINATES
        </text>
      </svg>
    </div>
  );
}

function GuestEditor({ p, set }: { p: Problem; set: (p: Problem) => void }) {
  const [q, Q] = useState('');
  const [page, Page] = useState(0);
  const filtered = p.guests.filter(g => `${g.id} ${g.name || ''}`.toLowerCase().includes(q.toLowerCase()));
  const max = Math.max(0, Math.ceil(filtered.length / 12) - 1);
  const current = Math.min(page, max);

  function update(g: Guest, patch: Partial<Guest>) {
    set({ ...p, guests: p.guests.map(x => (x.id === g.id ? { ...x, ...patch } : x)) });
  }

  async function file(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      if (f.size > 512 * 1024) throw new Error('CSV exceeds 512 KiB.');
      const guests = importGuests(await f.text());
      if (!window.confirm('Replace the guest list and clear its pair and lock constraints?')) return;
      set({ ...p, guests, together: [], apart: [], locked: {} });
      Q('');
      Page(0);
    } catch (e) {
      window.alert(err(e));
    }
  }

  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>Guest list</h2>
          <p className="muted">Manage individual comfort and access requirements.</p>
        </div>
        <div className="actions">
          <label className="button file">
            Import CSV
            <input type="file" accept=".csv,text/csv" onChange={file} />
          </label>
          <button
            disabled={p.guests.length >= 500}
            onClick={() => {
              const g = id('G', p.guests.map(x => x.id));
              set({ ...p, guests: [{ id: g, name: 'New guest' }, ...p.guests] });
              Q('');
              Page(0);
            }}
          >
            + Guest
          </button>
        </div>
      </div>
      <input
        aria-label="Search guests"
        placeholder="Search name or ID"
        value={q}
        onChange={e => {
          Q(e.target.value);
          Page(0);
        }}
      />
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">ID / name</th>
              <th scope="col">Warm required</th>
              <th scope="col">Warm preferred</th>
              <th scope="col">Wheelchair</th>
              <th scope="col" />
            </tr>
          </thead>
          <tbody>
            {filtered.slice(current * 12, current * 12 + 12).map(g => (
              <tr key={g.id}>
                <td>
                  <small>{g.id}</small>
                  <input aria-label={`Name ${g.id}`} value={g.name || ''} onChange={e => update(g, { name: e.target.value })} maxLength={100} />
                </td>
                {(['requiresWarm', 'prefersWarm', 'requiresWheelchair'] as const).map(k => (
                  <td key={k}>
                    <input aria-label={`${g.id} ${k}`} type="checkbox" checked={!!g[k]} onChange={e => update(g, { [k]: e.target.checked })} />
                  </td>
                ))}
                <td>
                  <button className="danger-text" disabled={p.guests.length === 1} onClick={() => set(removeGuest(p, g.id))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pager">
        <span>
          {filtered.length} guests · Page {current + 1}/{max + 1}
        </span>
        <button disabled={!current} onClick={() => Page(current - 1)}>
          Previous
        </button>
        <button disabled={current === max} onClick={() => Page(current + 1)}>
          Next
        </button>
      </div>
      <p className="small muted">CSV columns: id, name, requiresWarm, prefersWarm, requiresWheelchair (true/false).</p>
    </section>
  );
}

function TableEditor({ p, set }: { p: Problem; set: (p: Problem) => void }) {
  function update(t: VenueTable, patch: Partial<VenueTable>) {
    set({ ...p, tables: p.tables.map(x => (x.id === t.id ? { ...x, ...patch } : x)) });
  }
  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>Venue tables</h2>
          <p className="muted">Heating and wheelchair access are planner-defined. Table slots remain fixed on the floor plan.</p>
        </div>
        <button
          disabled={p.tables.length >= 80}
          onClick={() =>
            set({
              ...p,
              tables: [
                ...p.tables,
                { id: id('T', p.tables.map(x => x.id)), capacity: 10, heated: false, accessible: false, wheelchairSlots: 0, active: true },
              ],
            })
          }
        >
          + Table
        </button>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Table</th>
              <th scope="col">Capacity</th>
              <th scope="col">Heated</th>
              <th scope="col">Accessible</th>
              <th scope="col">Wheelchair slots</th>
              <th scope="col">Open</th>
              <th scope="col" />
            </tr>
          </thead>
          <tbody>
            {p.tables.map(t => (
              <tr key={t.id}>
                <td>{t.id}</td>
                <td>
                  <input
                    aria-label={`${t.id} capacity`}
                    type="number"
                    min={1}
                    max={50}
                    value={t.capacity}
                    onChange={e => {
                      const n = Math.max(1, Math.min(50, Math.trunc(Number(e.target.value) || 1)));
                      update(t, { capacity: n, wheelchairSlots: Math.min(n, t.wheelchairSlots || 0) });
                    }}
                  />
                </td>
                <td>
                  <input aria-label={`${t.id} heated`} type="checkbox" checked={!!t.heated} onChange={e => update(t, { heated: e.target.checked })} />
                </td>
                <td>
                  <input
                    aria-label={`${t.id} accessible`}
                    type="checkbox"
                    checked={!!t.accessible}
                    onChange={e => update(t, { accessible: e.target.checked, wheelchairSlots: e.target.checked ? Math.min(t.capacity, 2) : 0 })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`${t.id} wheelchair slots`}
                    type="number"
                    min={0}
                    max={t.capacity}
                    disabled={!t.accessible}
                    value={t.wheelchairSlots || 0}
                    onChange={e => update(t, { wheelchairSlots: Math.max(0, Math.min(t.capacity, Math.trunc(Number(e.target.value) || 0))) })}
                  />
                </td>
                <td>
                  <input aria-label={`${t.id} open`} type="checkbox" checked={t.active !== false} onChange={e => update(t, { active: e.target.checked })} />
                </td>
                <td>
                  <button disabled={p.tables.length === 1} className="danger-text" onClick={() => set(removeTable(p, t.id))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Constraints({ p, set }: { p: Problem; set: (p: Problem) => void }) {
  const [a, A] = useState('');
  const [b, B] = useState('');
  const [type, T] = useState<'apart' | 'together' | 'locked'>('apart');
  const choices = type === 'locked' ? p.tables : p.guests;
  const ok = p.guests.some(g => g.id === a) && choices.some(g => g.id === b) && (type === 'locked' || a !== b);

  function add() {
    if (!ok) return;
    if (type === 'locked') {
      set({ ...p, locked: { ...p.locked, [a]: b } });
      return;
    }
    const pair: [string, string] = [a, b];
    if (!(p[type] || []).some(x => x.includes(a) && x.includes(b))) {
      set({ ...p, [type]: [...(p[type] || []), pair] });
    }
  }

  return (
    <section className="panel">
      <h2>Hard seating constraints</h2>
      <p className="muted">These cannot be relaxed automatically. Locks are explicit planner decisions.</p>
      <div className="form-grid">
        <label>
          Rule
          <select
            value={type}
            onChange={e => {
              T(e.target.value as typeof type);
              B('');
            }}
          >
            <option value="apart">Keep apart</option>
            <option value="together">Keep together</option>
            <option value="locked">Lock to table</option>
          </select>
        </label>
        <label>
          Guest
          <select value={a} onChange={e => A(e.target.value)}>
            <option value="">Choose guest</option>
            {p.guests.map(g => (
              <option key={g.id} value={g.id}>
                {g.name || g.id} ({g.id})
              </option>
            ))}
          </select>
        </label>
        <label>
          {type === 'locked' ? 'Table' : 'Other guest'}
          <select value={b} onChange={e => B(e.target.value)}>
            <option value="">Choose</option>
            {type === 'locked'
              ? p.tables.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.label || t.id}
                  </option>
                ))
              : p.guests.map(g => (
                  <option key={g.id} value={g.id}>
                    {g.name || g.id} ({g.id})
                  </option>
                ))}
          </select>
        </label>
        <button disabled={!ok} onClick={add}>
          Add rule
        </button>
      </div>
      <div className="rule-list">
        {(['apart', 'together'] as const).flatMap(k =>
          (p[k] || []).map(([x, y], i) => (
            <div key={`${k}-${i}`}>
              <span>
                <b>{k === 'apart' ? 'Separate' : 'Together'}</b> {x} · {y}
              </span>
              <button onClick={() => set({ ...p, [k]: (p[k] || []).filter((_, j) => i !== j) })}>Remove</button>
            </div>
          ))
        )}
        {Object.entries(p.locked || {}).map(([g, t]) => (
          <div key={g}>
            <span>
              <b>Locked</b> {g} → {t}
            </span>
            <button
              onClick={() => {
                const locked = { ...p.locked };
                delete locked[g];
                set({ ...p, locked });
              }}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

function exportPlan(r: Revision) {
  const a = r.result?.assignments || {};
  const csv = ['id,name,table', ...r.problem.guests.map(g => [g.id, g.name, a[g.id]].map(csvCell).join(','))].join('\r\n');
  const u = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const l = document.createElement('a');
  l.href = u;
  l.download = `shaadios-plan-v${r.version}.csv`;
  l.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}

function Workspace({ user, onLogout, resumed }: { user: Identity; onLogout: () => void; resumed: boolean }) {
  const [rev, R] = useState<Revision | null>(null);
  const [draft, D] = useState<Problem>(emptyProblem);
  const [before, Before] = useState<Revision | null>(null);
  const [job, J] = useState<Job | null>(null);
  const [pending, Pending] = useState<{ eventId: string; request: SolveRequest } | null>(null);
  const [creation, Creation] = useState<{ eventId: string; problem: Problem } | null>(null);
  const [eventInput, EI] = useState('');
  const [jobInput, JI] = useState('');
  const [busy, B] = useState(false);
  const [message, M] = useState('');
  const [error, E] = useState('');
  const [tab, Tab] = useState('Plan');
  const [selected, S] = useState('');
  const [changesOnly, ChangesOnly] = useState(false);
  const [heater, H] = useState('');
  const [historyVersion, HV] = useState(0);
  const [history, History] = useState<Revision | null>(null);
  const [compare, Compare] = useState(false);
  const [mustReload, MustReload] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ctl.current?.abort();
    };
  }, []);

  const key = `shaadios:event:${user.sub}`;
  const activeKey = key + ':tab';
  const saved = useMemo(() => {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }, [key]);

  // Restore the current tab's published event only. Never resubmit a job on refresh.
  useEffect(() => {
    if (!resumed) {
      try { sessionStorage.removeItem(activeKey); } catch { /* optional */ }
      return;
    }
    try {
      const eventId = sessionStorage.getItem(activeKey);
      if (eventId && isUuid(eventId)) void run(() => openEvent(eventId));
    } catch {
      // The Recent wedding button is still available when storage is restricted.
    }
  }, [activeKey, resumed]);

  const dirty = !!rev && JSON.stringify(draft) !== JSON.stringify(rev.problem);
  const pendingJob = !!job && !terminal.has(job.status);
  const locked = busy || !!pending || !!creation || pendingJob;

  function setDraft(p: Problem) {
    D(p);
    M('Draft updated. Published seating is unchanged.');
  }

  function sync(r: Revision) {
    MustReload(false);
    R(r);
    D(copy(r.problem));
    EI(r.eventId);
    S('');
    ChangesOnly(false);
    History(null);
    HV(Math.max(0, r.version - 1));
    try {
      sessionStorage.setItem(activeKey, r.eventId);
    } catch {
      /* optional */
    }
    try {
      localStorage.setItem(key, r.eventId);
    } catch {
      /* optional */
    }
  }

  async function run(f: () => Promise<void>) {
    B(true);
    E('');
    M('');
    try {
      await f();
    } catch (e) {
      if (alive.current) E(err(e));
    } finally {
      if (alive.current) B(false);
    }
  }

  async function read(id: string, withPrior = true) {
    const r = await api.read(id);
    if (!alive.current) return;
    sync(r);
    Before(null);
    if (withPrior && r.version > 1) {
      try {
        const p = await api.readPlan(id, r.version - 1);
        if (alive.current) Before(p);
      } catch {
        /* current plan remains available */
      }
    }
  }

  async function openEvent(id: string) {
    if (dirty && !window.confirm('Discard the current local draft?')) return;
    if (!isUuid(id)) throw new Error('Enter a valid event UUID.');
    await read(id);
    J(null);
    Pending(null);
    Creation(null);
    try {
      JI(localStorage.getItem(`${key}:job:${id}`) || '');
    } catch {
      JI('');
    }
  }

  async function create(p: Problem) {
    validateDraft(p);
    const req = { eventId: crypto.randomUUID(), problem: copy(p) };
    Creation(req);
    await finishCreate(req);
  }

  async function finishCreate(req: { eventId: string; problem: Problem }) {
    try {
      await api.create(req.eventId, req.problem);
      await read(req.eventId);
      Creation(null);
      J(null);
      Pending(null);
      M('Wedding created. Click "Generate seating" to run AWS CP-SAT optimization.');
      Tab('Plan');
    } catch (e) {
      if (e instanceof ApiError && [400, 409, 413].includes(e.status)) Creation(null);
      throw e;
    }
  }

  async function follow(first: Job) {
    J(first);
    JI(first.jobId);
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    const done = await api.wait(first, j => {
      if (alive.current) J(j);
    }, c.signal);
    if (!alive.current) return;
    J(done);
    Pending(null);
    if (done.status === 'SUCCEEDED') {
      const latest = await api.read(done.eventId);
      let prior: Revision | null = null;
      try {
        if (latest.version > 1) prior = await api.readPlan(latest.eventId, latest.version - 1);
      } catch {
        /* comparison optional */
      }
      if (!alive.current) return;
      sync(latest);
      Before(prior);
      M(`Published version ${done.planVersion ?? latest.version} atomically.`);
      Tab('Plan');
    } else {
      if (done.status === 'STALE') MustReload(true);
      E(
        done.status === 'STALE'
          ? 'Another job published first. Reload latest before re-submitting.'
          : `${done.status}: ${done.result?.message || done.failureCode || 'No valid candidate was published.'} The last published plan remains unchanged.`
      );
    }
  }

  async function submit(req: { eventId: string; request: SolveRequest }) {
    if (job?.jobId !== req.request.jobId) J(null);
    Pending(req);
    try {
      localStorage.setItem(`${key}:job:${req.eventId}`, req.request.jobId);
    } catch {
      /* optional */
    }
    try {
      const j = await api.submit(req.eventId, req.request);
      await follow(j);
    } catch (e) {
      if (e instanceof ApiError && [400, 409, 413].includes(e.status)) Pending(null);
      if (e instanceof ApiError && e.status === 409) MustReload(true);
      throw e;
    }
  }

  function solve() {
    return run(async () => {
      if (!rev) throw new Error('Create a wedding first.');
      if (mustReload) throw new Error('Reload the latest event before submitting a new job.');
      validateDraft(draft);
      await submit({
        eventId: rev.eventId,
        request: { jobId: crypto.randomUUID(), expectedVersion: rev.version, problem: copy(draft) },
      });
    });
  }

  function reload() {
    if (rev && (!dirty || window.confirm('Discard local draft and load published state?'))) {
      void run(async () => {
        await read(rev.eventId);
        J(null);
        Pending(null);
        M('Latest published version loaded.');
      });
    }
  }

  function resume() {
    void run(async () => {
      if (!rev || !isUuid(jobInput)) throw new Error('Enter a valid job UUID.');
      await follow(await api.job(rev.eventId, jobInput));
    });
  }

  const result = rev?.result;
  const m = result?.metrics;
  const shown = rev || { eventId: '', version: 0, problem: draft, result: null };
  const table = shown.problem.tables.find(t => t.id === selected);
  const assignments = result?.assignments || {};
  const priorAssign = before?.result?.assignments || {};
  const tableGuestsAll = shown.problem.guests.filter(g => assignments[g.id] === selected);
  const tableGuests =
    before && changesOnly
      ? tableGuestsAll.filter(g => !priorAssign[g.id] || priorAssign[g.id] !== selected)
      : tableGuestsAll;

  const diff = rev && before ? diffPlans(before, rev) : [];
  const movedDiffCount = diff.filter(g => g.kind === 'moved').length;
  const newDiffCount = diff.filter(g => g.kind === 'new').length;
  const retainedDiffCount = diff.filter(g => g.kind === 'retained').length;
  const removedDiffCount = before ? Object.keys(priorAssign).filter(g => !assignments[g]).length : 0;

  const heating = rev ? draft.tables.filter(t => t.heated && t.active !== false) : [];
  const preservedCount = m?.existingGuests ? m.existingGuests - (m.movedGuests || 0) : 0;
  const preservedPct = m?.existingGuests ? (100 * preservedCount) / m.existingGuests : null;

  return (
    <div className="shell">
      <header>
        <a className="planner-brand" href="#top" aria-label="ShaadiOS home"><Brand /></a>
        <div className="header-right">
          <span className="connection">
            <i /> AWS ap-south-1
          </span>
          <span className="user">{user.username}</span>
          <a className="button planner-home" href="#top">Home</a>
          <button onClick={onLogout}>Sign out</button>
        </div>
      </header>

      <main className="workspace">
        <section className="studio-bar" aria-label="Wedding session controls">
          <div className="studio-title">
            <div>
              <div className="eyebrow">WINTER PLANNING STUDIO</div>
              <h1>
                Winter wedding <em>seating.</em>
              </h1>
            </div>
            <div className="actions">
              <button
                className="primary"
                disabled={locked}
                onClick={() =>
                  void run(async () => {
                    if (rev && !window.confirm('Create a separate sample wedding?')) return;
                    await create(freshSample());
                  })
                }
              >
                Load 400-guest sample
              </button>
              <button
                disabled={locked}
                onClick={() =>
                  void run(async () => {
                    if (rev && !window.confirm('Create a separate wedding?')) return;
                    await create(emptyProblem());
                  })
                }
              >
                New wedding
              </button>
            </div>
          </div>

          <div className="eventbar-inline">
            <label className="event-id-field">
              <span className="visually-hidden">Event ID</span>
              <input value={eventInput} onChange={e => EI(e.target.value)} placeholder="Open existing event UUID…" disabled={locked} />
            </label>
            <button disabled={locked || !eventInput} onClick={() => void run(() => openEvent(eventInput.trim()))}>
              Open
            </button>
            {saved && (
              <button disabled={locked} onClick={() => void run(() => openEvent(saved))}>
                Recent
              </button>
            )}
            {rev && (
              <button disabled={locked} onClick={reload}>
                Reload latest
              </button>
            )}
            <span className={`version ${dirty ? 'version-dirty' : ''}`}>
              {rev ? `Published v${rev.version}` : 'No event selected'}
              {dirty ? ' · Draft edited' : ''}
            </span>
          </div>
        </section>

        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        {message && (
          <div className="notice" role="status">
            {message}
          </div>
        )}

        {(job || pending || creation) && (
          <section className="jobbar" aria-live="polite">
            <div>
              <b>{creation ? 'Event creation' : `Optimization · ${job?.status || 'Submission pending'}`}</b>
              <small>{job?.jobId || pending?.request.jobId || creation?.eventId}</small>
            </div>
            {busy && <span className="spinner" />}
            {!busy && creation && <button onClick={() => void run(() => finishCreate(creation))}>Retry same creation</button>}
            {!busy && pending && <button onClick={() => void run(() => submit(pending))}>Retry same request</button>}
            {!busy && pendingJob && <button onClick={resume}>Resume polling</button>}
            {!busy && (pending || creation || pendingJob) && (
              <button
                onClick={() => {
                  if (window.confirm('Stop tracking locally? The server job may still publish. Open or reload the event before making another change.')) {
                    Pending(null);
                    Creation(null);
                    J(null);
                    MustReload(true);
                    M('Tracking stopped locally; reload event before submitting.');
                  }
                }}
              >
                Stop tracking
              </button>
            )}
          </section>
        )}

        {preservedPct !== null && m && (
          <section className="preservation-banner" aria-label="Re-optimization seat preservation summary">
            <div className="preservation-main">
              <div>
                <div className="eyebrow">MINIMUM-MOVES RE-SOLVE</div>
                <div className="preservation-headline">
                  <strong>{preservedPct.toFixed(2)}%</strong>
                  <span>existing seating preserved</span>
                </div>
              </div>
              <div className="preservation-pills">
                <span className="pill kept">{preservedCount} Preserved</span>
                <span className="pill moved">{m.movedGuests} Moved</span>
                <span className="pill new">{m.newGuests} New RSVPs</span>
              </div>
            </div>
            <div className="preservation-track" role="img" aria-label={`${preservedPct.toFixed(2)} percent preserved`}>
              <div className="preservation-fill" style={{ width: `${Math.max(0, Math.min(100, preservedPct))}%` }} />
            </div>
          </section>
        )}

        <div className="stats">
          <Stat
            label="Published guests"
            value={Object.keys(assignments).length}
            detail={rev ? `${rev.problem.guests.length} in published input` : 'Create an event'}
          />
          <Stat
            label="Existing seats preserved"
            value={preservedPct !== null ? `${preservedPct.toFixed(2)}%` : '—'}
            detail={m?.existingGuests ? `${m.movedGuests || 0} moved of ${m.existingGuests}` : 'Shown after re-solve'}
            tone={preservedPct !== null ? 'good' : undefined}
          />
          <Stat
            label="Hard violations"
            value={result?.accepted ? (result.violations?.length ?? '—') : '—'}
            detail={result?.status || 'No validated result'}
            tone={result?.accepted && result.violations?.length === 0 ? 'good' : undefined}
          />
          <Stat
            label="Solver time"
            value={result?.solveTimeMs != null ? `${(result.solveTimeMs / 1000).toFixed(2)} s` : '—'}
            detail={result?.totalTimeMs != null ? `Total ${ (result.totalTimeMs / 1000).toFixed(2) } s · excludes cold start` : 'OR-Tools CP-SAT'}
          />
        </div>

        <nav className="tabs" aria-label="Workspace sections">
          {['Plan', 'Guests', 'Tables', 'Constraints', 'History'].map(t => (
            <button key={t} className={tab === t ? 'active' : ''} aria-current={tab === t ? 'page' : undefined} onClick={() => Tab(t)}>
              {t}
            </button>
          ))}
        </nav>

        {!rev ? (
          <section className="panel empty">
            <h2>Start with a wedding.</h2>
            <p>
              Click <b>Load 400-guest sample</b> or <b>New wedding</b> above. Both persist in DynamoDB and run OR-Tools CP-SAT asynchronously on AWS Lambda.
            </p>
          </section>
        ) : (
          <>
            {tab === 'Plan' && (
              <>
                <section className="panel controls-strip" aria-label="Last-minute disruption controls">
                  <div className="controls-strip-row">
                    <div>
                      <h2>Last-minute disruption &amp; solve</h2>
                      <p className="small muted">
                        Draft: <b>{draft.guests.length}</b> guests · <b>{draft.tables.filter(t => t.active !== false).length}</b> open tables ·{' '}
                        <b>{heating.length}</b> heated {dirty ? '· Unsaved draft changes' : '· Matches published'}
                      </p>
                    </div>
                    <div className="actions">
                      <fieldset disabled={locked} className="actions">
                        <button
                          onClick={() => {
                            try {
                              setDraft(lateGuests(draft));
                            } catch (e) {
                              E(err(e));
                            }
                          }}
                        >
                          + 8 late RSVPs
                        </button>
                        <select aria-label="Heater to disable" value={heater} onChange={e => H(e.target.value)}>
                          <option value="">Choose heated table</option>
                          {heating.map(t => (
                            <option value={t.id} key={t.id}>
                              {t.id}
                            </option>
                          ))}
                        </select>
                        <button
                          disabled={!heating.some(t => t.id === heater)}
                          onClick={() => {
                            setDraft({ ...draft, tables: draft.tables.map(t => (t.id === heater ? { ...t, heated: false } : t)) });
                            H('');
                          }}
                        >
                          Disable heater
                        </button>
                        <button
                          disabled={!dirty}
                          onClick={() => {
                            D(copy(rev.problem));
                            M('Draft reset to published input.');
                          }}
                        >
                          Reset
                        </button>
                      </fieldset>
                      <button className="primary" disabled={locked || mustReload} onClick={() => void solve()}>
                        {busy ? 'Solving…' : result ? 'Re-optimize draft' : 'Generate seating'}
                      </button>
                    </div>
                  </div>
                </section>

                <div className="plan-grid">
                  <section className="panel">
                    <div className="section-head">
                      <div>
                        <h2>Published floor plan · v{rev.version}</h2>
                        <p className="muted">Fixed table coordinates — click any table to inspect guests.</p>
                      </div>
                      <button disabled={!result?.accepted} onClick={() => exportPlan(rev)}>
                        Export CSV
                      </button>
                    </div>
                    <Floor revision={shown} selected={selected} onSelect={S} before={before} />
                    <div className="legend">
                      <span className="leg-heat">● Heated</span>
                      <span className="leg-norm">● Normal</span>
                      <span className="leg-moved">M Moved guest(s)</span>
                      <span className="leg-new">+ New RSVP(s)</span>
                      <span className="leg-off">◌ Heater OFF</span>
                      <span>♿ Accessible</span>
                    </div>
                  </section>

                  <div className="side-column">
                    <section className="panel inspector">
                      <div className="section-head">
                        <div>
                          <h2>{table ? table.label || table.id : 'Table inspector'}</h2>
                          {table && (
                            <p className="small muted">
                              {tableGuestsAll.length}/{table.capacity} guests · {table.heated ? 'Heated' : 'Normal'} ·{' '}
                              {table.accessible ? `${table.wheelchairSlots || 0} wheelchair` : 'No wheelchair'}
                            </p>
                          )}
                        </div>
                        {before && table && (
                          <button className="small-btn" onClick={() => ChangesOnly(!changesOnly)}>
                            {changesOnly ? 'Show all' : 'Changes only'}
                          </button>
                        )}
                      </div>
                      {table ? (
                        <>
                          <button
                            className="wide"
                            disabled={locked || !draft.tables.some(t => t.id === table.id && t.active !== false)}
                            onClick={() =>
                              setDraft({ ...draft, tables: draft.tables.map(t => (t.id === table.id ? { ...t, active: false } : t)) })
                            }
                          >
                            Close this table in draft
                          </button>
                          <div className="guest-list">
                            {tableGuests.length === 0 ? (
                              <p className="small muted">No matching guests at this table.</p>
                            ) : (
                              tableGuests.map(g => {
                                const prevTid = priorAssign[g.id];
                                const isNew = !!before && !prevTid;
                                const isMoved = !!before && !!prevTid && prevTid !== table.id;
                                return (
                                  <div key={g.id} className={isMoved ? 'guest-moved' : isNew ? 'guest-new' : ''}>
                                    <div className="guest-row-top">
                                      <b>{g.name || g.id}</b>
                                      {isMoved && <span className="pill moved">Moved from {prevTid}</span>}
                                      {isNew && <span className="pill new">New RSVP</span>}
                                      {before && !isMoved && !isNew && <span className="pill kept">Preserved</span>}
                                    </div>
                                    <small>
                                      {g.id}
                                      {g.requiresWarm ? ' · Warm required' : ''}
                                      {g.requiresWheelchair ? ' · Wheelchair' : ''}
                                      {g.prefersWarm ? (table.heated ? ' · Warm met' : ' · Warm unmet') : ''}
                                      {shown.problem.locked?.[g.id] === table.id ? ' · Locked' : ''}
                                    </small>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </>
                      ) : (
                        <p className="muted">Choose a table on the floor plan to inspect assigned guests, movement history, and satisfied constraints.</p>
                      )}
                    </section>

                    <section className="panel opt-report" aria-label="Compact optimization report">
                      <div className="section-head">
                        <h2>Optimization report</h2>
                        {result?.status && (
                          <span className={`pill ${result.accepted ? 'kept' : 'warn'}`}>{result.status}</span>
                        )}
                      </div>
                      {result ? (
                        <dl className="report-grid">
                          <div>
                            <dt>Validation</dt>
                            <dd>
                              {result.accepted && (result.violations?.length ?? 0) === 0
                                ? '0 hard violations'
                                : `${result.violations?.length ?? '—'} violations`}
                            </dd>
                          </div>
                          <div>
                            <dt>Solver / Total</dt>
                            <dd>
                              {result.solveTimeMs != null ? `${(result.solveTimeMs / 1000).toFixed(2)}s` : '—'} /{' '}
                              {result.totalTimeMs != null ? `${(result.totalTimeMs / 1000).toFixed(2)}s` : '—'}
                            </dd>
                          </div>
                          <div>
                            <dt>Warm prefs</dt>
                            <dd>
                              {m?.warmPreferencesSatisfied ?? '—'}/{m?.warmPreferencesTotal ?? '—'}
                            </dd>
                          </div>
                          <div>
                            <dt>Variables</dt>
                            <dd>{result.variableCount?.toLocaleString() ?? '—'}</dd>
                          </div>
                          <div>
                            <dt>Optimality</dt>
                            <dd>
                              {result.minimumMovesProven
                                ? 'Minimum moves proven'
                                : result.status === 'OPTIMAL'
                                  ? 'Optimal initial allocation'
                                  : result.status === 'FEASIBLE'
                                    ? 'Valid feasible candidate'
                                    : result.status}
                            </dd>
                          </div>
                          {result.objectiveValue != null && (
                            <div>
                              <dt>Obj / Bound</dt>
                              <dd>
                                {result.objectiveValue} / {result.bestObjectiveBound ?? '—'}
                              </dd>
                            </div>
                          )}
                        </dl>
                      ) : (
                        <p className="small muted">Run optimization to inspect solver status, execution time, and independent validation.</p>
                      )}
                    </section>
                  </div>
                </div>

                {before && (
                  <section className="panel">
                    <div className="section-head">
                      <div>
                        <h2>
                          Before &amp; after · v{before.version} → v{rev.version}
                        </h2>
                        <p className="muted">
                          {retainedDiffCount} retained · {movedDiffCount} moved · {newDiffCount} new · {removedDiffCount} removed
                        </p>
                      </div>
                      <button onClick={() => Compare(!compare)}>{compare ? 'Hide comparison' : 'Compare plans'}</button>
                    </div>
                    {compare && (
                      <>
                        <div className="compare">
                          <div>
                            <h3>Before · v{before.version}</h3>
                            <Floor revision={before} selected="" />
                          </div>
                          <div>
                            <h3>After · v{rev.version}</h3>
                            <Floor revision={rev} selected={selected} onSelect={S} before={before} />
                          </div>
                        </div>
                        <div className="scroll diff-scroll">
                          <table>
                            <thead>
                              <tr>
                                <th scope="col">Guest</th>
                                <th scope="col">Before</th>
                                <th scope="col">After</th>
                                <th scope="col">Change</th>
                              </tr>
                            </thead>
                            <tbody>
                              {diff
                                .filter(g => g.kind !== 'retained')
                                .map(g => (
                                  <tr key={g.id}>
                                    <td>{g.id}</td>
                                    <td>{g.from || '—'}</td>
                                    <td>{g.to}</td>
                                    <td>
                                      <span className={`pill ${g.kind === 'moved' ? 'moved' : 'new'}`}>
                                        {g.kind === 'moved' ? 'Moved' : 'New RSVP'}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </section>
                )}
              </>
            )}

            {tab === 'Guests' && (
              <fieldset disabled={locked}>
                <GuestEditor p={draft} set={setDraft} />
              </fieldset>
            )}
            {tab === 'Tables' && (
              <fieldset disabled={locked}>
                <TableEditor p={draft} set={setDraft} />
              </fieldset>
            )}
            {tab === 'Constraints' && (
              <fieldset disabled={locked}>
                <Constraints p={draft} set={setDraft} />
              </fieldset>
            )}
            {tab === 'History' && (
              <section className="panel">
                <h2>Immutable plan history</h2>
                <div className="actions">
                  <input aria-label="Plan version" type="number" min={0} max={rev.version} value={historyVersion} onChange={e => HV(Number(e.target.value))} />
                  <button
                    disabled={busy || !Number.isInteger(historyVersion) || historyVersion < 0 || historyVersion > rev.version}
                    onClick={() => void run(async () => History(await api.readPlan(rev.eventId, historyVersion)))}
                  >
                    Read version
                  </button>
                </div>
                {history && (
                  <>
                    <p>
                      Version {history.version} · {Object.keys(history.result?.assignments || {}).length} assigned guests
                    </p>
                    <Floor revision={history} selected={selected} onSelect={S} />
                    <button disabled={!history.result?.accepted} onClick={() => exportPlan(history)}>
                      Export this version
                    </button>
                  </>
                )}
              </section>
            )}

            <details className="panel recovery-details">
              <summary>Job recovery &amp; manual status polling</summary>
              <p className="small muted">
                If polling was interrupted, paste the original job UUID. Resuming reads existing status without submitting another solve.
              </p>
              <div className="actions">
                <input aria-label="Job ID" placeholder="Job UUID" value={jobInput} onChange={e => JI(e.target.value)} disabled={busy} />
                <button disabled={busy || !jobInput} onClick={resume}>
                  Resume job
                </button>
              </div>
            </details>
          </>
        )}
      </main>
      <footer>ShaadiOS · CP-SAT + independent validation · AWS-backed planner · Table-level seating, not individual chairs</footer>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<Identity | null>(null);
  const [hash, setHash] = useState(window.location.hash);
  const [status, setStatus] = useState<'restoring' | 'retry' | 'ready'>(() => auth.hasSession() ? 'restoring' : 'ready');
  const [resumed, setResumed] = useState(false);
  const mode = accountMode(hash);
  const planner = hash === '#planner';

  function replaceRoute(next: string) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search + next);
    setHash(next);
  }

  function endSession(next: string) {
    auth.logout();
    setUser(null);
    setResumed(false);
    setStatus('ready');
    replaceRoute(next);
  }

  useEffect(() => {
    const sync = () => setHash(window.location.hash);
    window.addEventListener('hashchange', sync);
    const unsubscribe = auth.onExpired(() => endSession('#signin'));
    return () => {
      window.removeEventListener('hashchange', sync);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (status !== 'restoring') return;
    let cancelled = false;
    auth.restore().then(identity => {
      if (cancelled) return;
      if (identity) {
        setUser(identity);
        setResumed(true);
      }
      setStatus('ready');
    }).catch(() => {
      if (!cancelled) setStatus('retry');
    });
    return () => { cancelled = true; };
  }, [status]);

  useEffect(() => {
    if (status !== 'ready') return;
    if (user && mode) {
      replaceRoute('#planner');
      return;
    }
    if (planner || mode || !hash || hash === '#top') window.scrollTo(0, 0);
    else document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash, user, planner, mode, status]);

  function signedIn(identity: Identity) {
    // A slow login may finish after the visitor left the account form.
    const current = window.location.hash;
    if (!accountMode(current) && current !== '#planner') {
      auth.logout();
      return;
    }
    setUser(identity);
    replaceRoute('#planner');
  }

  if (status !== 'ready') {
    return (
      <main className="session-panel">
        <Brand />
        {status === 'restoring' ? (
          <p role="status">Restoring your session…</p>
        ) : (
          <>
            <p role="alert">Could not check your session. Check your connection and try again.</p>
            <div className="actions">
              <button className="primary" onClick={() => setStatus('restoring')}>Retry</button>
              <button onClick={() => endSession('')}>Sign out and go home</button>
            </div>
          </>
        )}
      </main>
    );
  }

  if (!user) {
    const form = mode || (planner ? 'login' : null);
    return form ? <Login key={form} mode={form} onLogin={signedIn} /> : <Landing />;
  }

  function signOut() {
    try {
      sessionStorage.removeItem(`shaadios:event:${user!.sub}:tab`);
    } catch { /* optional */ }
    endSession('');
  }
  return (
    <>
      {/* Keep the same workspace mounted while browsing Home, including any draft or active poll. */}
      <div hidden={!planner}>
        <Workspace key={user.sub} user={user} onLogout={signOut} resumed={resumed} />
      </div>
      {!planner && <Landing onLogout={signOut} />}
    </>
  );
}
