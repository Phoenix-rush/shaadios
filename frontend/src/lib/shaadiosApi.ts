export type Guest = {
    id: string;
    name?: string;
    requiresWarm?: boolean;
    prefersWarm?: boolean;
    requiresWheelchair?: boolean;
};
export type VenueTable = {
    id: string;
    capacity: number;
    heated?: boolean;
    accessible?: boolean;
    wheelchairSlots?: number;
    active?: boolean;
    label?: string;
    x?: number;
    y?: number;
};
export type Problem = {
    guests: Guest[];
    tables: VenueTable[];
    together?: [
        string,
        string
    ][];
    apart?: [
        string,
        string
    ][];
    locked?: Record<string, string>;
};
export type Metrics = {
    existingGuests?: number;
    newGuests?: number;
    removedGuests?: number;
    movedGuests?: number;
    movedGuestIds?: string[];
    movementPct?: number | null;
    warmPreferencesSatisfied?: number;
    warmPreferencesTotal?: number;
};
export type Result = {
    status: string;
    accepted: boolean;
    assignments?: Record<string, string> | null;
    violations?: string[];
    metrics?: Metrics;
    solveTimeMs?: number;
    totalTimeMs?: number;
    variableCount?: number;
    objectiveValue?: number;
    bestObjectiveBound?: number;
    minimumMovesProven?: boolean;
    message?: string;
};
export type JobStatus = 'QUEUED' | 'RUNNING' | 'CANDIDATE' | 'SUCCEEDED' | 'INFEASIBLE' | 'UNKNOWN' | 'STALE' | 'FAILED';
export type Job = {
    eventId: string;
    jobId: string;
    status: JobStatus;
    baseVersion: number;
    planVersion?: number;
    pollUrl: string;
    updatedAt?: string;
    result?: Result | null;
    failureCode?: string;
};
export type Revision = {
    eventId: string;
    version: number;
    problem: Problem;
    result: Result | null;
};
export type SolveRequest = {
    jobId: string;
    expectedVersion: number;
    problem?: Problem;
};
export const terminal = new Set<JobStatus>(['SUCCEEDED', 'INFEASIBLE', 'UNKNOWN', 'STALE', 'FAILED']);
export class ApiError extends Error {
    constructor(public status: number, message: string) { super(message); this.name = 'ApiError'; }
}
export function createShaadiApi(baseUrl: string, token: () => Promise<string>) {
    async function call<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
        const r = await fetch(baseUrl.replace(/\/$/, '') + path, { method, signal, headers: { Authorization: `Bearer ${await token()}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
        const data = await r.json().catch(() => ({}));
        if (!r.ok)
            throw new ApiError(r.status, typeof data.error === 'string' ? data.error : `HTTP ${r.status}`);
        return data as T;
    }
    const e = (id: string) => `/events/${encodeURIComponent(id)}`;
    const job = (id: string, jid: string, signal?: AbortSignal) => call<Job>(`${e(id)}/jobs/${encodeURIComponent(jid)}`, 'GET', undefined, signal);
    return { create: (id: string, problem: Problem) => call<{
            eventId: string;
            version: number;
        }>('/events', 'POST', { eventId: id, problem }), read: (id: string) => call<Revision>(e(id)), readPlan: (id: string, v: number) => call<Revision>(`${e(id)}/plans/${v}`), submit: (id: string, req: SolveRequest) => call<Job>(`${e(id)}/solve`, 'POST', req), job,
        async wait(initial: Job, onUpdate?: (job: Job) => void, signal?: AbortSignal) { let j = initial; const end = Date.now() + 240000; while (!terminal.has(j.status)) {
            if (signal?.aborted)
                throw new DOMException('Polling cancelled', 'AbortError');
            if (Date.now() > end)
                throw new Error('Still processing. Resume polling using the same job ID.');
            await new Promise<void>(r => setTimeout(r, 1500));
            if (signal?.aborted)
                throw new DOMException('Polling cancelled', 'AbortError');
            j = await job(j.eventId, j.jobId, signal);
            onUpdate?.(j);
        } return j; }
    };
}
