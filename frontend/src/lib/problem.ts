import type { Guest, Problem, Revision, VenueTable } from './shaadiosApi';
export const copy = <T,>(value: T): T => structuredClone(value);
export const id = (prefix: string, existing: string[]) => { let n = 1; while (existing.includes(`${prefix}${String(n).padStart(3, '0')}`))
    n++; return `${prefix}${String(n).padStart(3, '0')}`; };
export function removeGuest(p: Problem, g: string): Problem { const locked = { ...p.locked }; delete locked[g]; return { ...p, guests: p.guests.filter(x => x.id !== g), together: (p.together || []).filter(x => !x.includes(g)), apart: (p.apart || []).filter(x => !x.includes(g)), locked }; }
export function removeTable(p: Problem, t: string): Problem { return { ...p, tables: p.tables.filter(x => x.id !== t), locked: Object.fromEntries(Object.entries(p.locked || {}).filter(([, v]) => v !== t)) }; }
export function lateGuests(p: Problem, count = 8): Problem { if (p.guests.length + count > 500)
    throw new Error('Maximum 500 guests.'); const guests = [...p.guests]; for (let n = 0; n < count; n++) {
    const key = id('L', guests.map(g => g.id));
    guests.push({ id: key, name: `Late RSVP ${key}`, requiresWarm: n < 3, prefersWarm: n < 3 });
} return { ...p, guests }; }
export function emptyProblem(): Problem { return { guests: [{ id: 'G001', name: 'Guest 1' }], tables: [{ id: 'T01', capacity: 10, heated: true, accessible: true, wheelchairSlots: 2, active: true }], together: [], apart: [], locked: {} }; }
export function validateDraft(p: Problem) { if (!p.guests.length || p.guests.length > 500 || !p.tables.length || p.tables.length > 80)
    throw new Error('Use 1–500 guests and 1–80 tables.'); const check = (rows: {
    id: string;
}[]) => { const ids = rows.map(r => r.id); if (ids.some(x => !x.trim() || x.length > 128) || new Set(ids).size !== ids.length)
    throw new Error('IDs must be unique, non-empty, at most 128 characters.'); }; check(p.guests); check(p.tables); for (const t of p.tables) {
    const s = t.wheelchairSlots || 0;
    if (!Number.isInteger(t.capacity) || t.capacity < 1 || t.capacity > 50 || !Number.isInteger(s) || s < 0 || s > t.capacity || (!t.accessible && s))
        throw new Error(`Invalid capacity or wheelchair slots at ${t.id}.`);
} const guests = new Set(p.guests.map(g => g.id)), tables = new Set(p.tables.map(t => t.id)); for (const pairs of [p.together || [], p.apart || []]) {
    if (pairs.length > 2000 || pairs.some(([a, b]) => a === b || !guests.has(a) || !guests.has(b)))
        throw new Error('Invalid guest pair.');
} for (const [g, t] of Object.entries(p.locked || {}))
    if (!guests.has(g) || !tables.has(t))
        throw new Error('Invalid locked assignment.'); if (new TextEncoder().encode(JSON.stringify(p)).length > 96 * 1024)
    throw new Error('Wedding snapshot exceeds 96 KiB.'); }
// RFC-style quoted fields, CRLF and escaped quotes; reject unclosed quoted values.
export function parseCsv(text: string): string[][] { const out: string[][] = []; let row: string[] = [], field = '', quoted = false, after = false; for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
        if (c === '"') {
            if (text[i + 1] === '"') {
                field += '"';
                i++;
            }
            else {
                quoted = false;
                after = true;
            }
        }
        else
            field += c;
        continue;
    }
    if (c === ',' || c === '\n' || c === '\r') {
        row.push(field);
        field = '';
        after = false;
        if (c !== ',') {
            if (c === '\r' && text[i + 1] === '\n')
                i++;
            if (row.some(x => x.trim()))
                out.push(row);
            row = [];
        }
        continue;
    }
    if (after)
        throw new Error('Unexpected text after quoted CSV field.');
    if (c === '"') {
        if (field)
            throw new Error('Unexpected quote in CSV.');
        quoted = true;
    }
    else
        field += c;
} if (quoted)
    throw new Error('Unclosed CSV quote.'); row.push(field); if (row.some(x => x.trim()))
    out.push(row); return out; }
export function importGuests(text: string): Guest[] { const [header, ...rows] = parseCsv(text.replace(/^\uFEFF/, '')); if (!header)
    throw new Error('CSV is empty.'); const keys = header.map(x => x.trim().toLowerCase()); if (!keys.includes('id') || new Set(keys).size !== keys.length)
    throw new Error('CSV needs a unique id column.'); const bool = (x: string) => { const v = x.trim().toLowerCase(); if (['true', '1', 'yes'].includes(v))
    return true; if (['false', '0', 'no', ''].includes(v))
    return false; throw new Error(`Invalid boolean: ${x}`); }; const guests = rows.map((r, i) => { if (r.length !== keys.length)
    throw new Error(`CSV row ${i + 2} has the wrong number of columns.`); const get = (k: string) => r[keys.indexOf(k)] || ''; return { id: get('id').trim(), name: get('name').trim(), requiresWarm: bool(get('requireswarm')), prefersWarm: bool(get('preferswarm')), requiresWheelchair: bool(get('requireswheelchair')) }; }); if (!guests.length || guests.length > 500 || new Set(guests.map(g => g.id)).size !== guests.length || guests.some(g => !g.id || g.id.length > 128))
    throw new Error('CSV must contain 1–500 unique, non-empty guest IDs.'); return guests; }
export function diffPlans(before: Revision | null, after: Revision) { const a = before?.result?.assignments || {}, b = after.result?.assignments || {}; return Object.keys(b).sort().map(g => ({ id: g, from: a[g] || null, to: b[g], kind: !a[g] ? 'new' : a[g] === b[g] ? 'retained' : 'moved' })); }
export function tableGuests(p: Problem, assign: Record<string, string>, t: VenueTable) { return p.guests.filter(g => assign[g.id] === t.id); }
export function csvCell(value: unknown) { let s = String(value ?? ''); if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s))
    s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; }
