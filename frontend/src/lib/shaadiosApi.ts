// Framework-neutral API client. Obtain a Cognito access token through your login UI.
export type Guest = { id: string; requiresWarm?: boolean; prefersWarm?: boolean; requiresWheelchair?: boolean; name?: string };
export type VenueTable = { id: string; capacity: number; heated?: boolean; accessible?: boolean; wheelchairSlots?: number; active?: boolean; x?: number; y?: number; label?: string };
export type Problem = { guests: Guest[]; tables: VenueTable[]; together?: [string, string][]; apart?: [string, string][]; locked?: Record<string, string> };
export type JobStatus = 'QUEUED' | 'RUNNING' | 'CANDIDATE' | 'SUCCEEDED' | 'INFEASIBLE' | 'UNKNOWN' | 'STALE' | 'FAILED';
export type Result = { status: string; accepted: boolean; assignments?: Record<string, string> | null; violations?: string[]; metrics?: Record<string, unknown>; solveTimeMs?: number; minimumMovesProven?: boolean; message?: string };
export type Job = { eventId: string; jobId: string; status: JobStatus; baseVersion: number; planVersion?: number; pollUrl: string; result?: Result | null; failureCode?: string };
export type Revision = { eventId: string; version: number; problem: Problem; result: Result | null };
export type SolveRequest = { jobId: string; expectedVersion: number; problem?: Problem };
const terminal = new Set<JobStatus>(['SUCCEEDED', 'INFEASIBLE', 'UNKNOWN', 'STALE', 'FAILED']);
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
export function createShaadiApi(baseUrl: string, token: () => Promise<string>) {
  async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const r = await fetch(baseUrl.replace(/\/$/, '') + path, { method, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new ApiError(r.status, data.error || `HTTP ${r.status}`);
    return data as T;
  }
  return {
    create: (eventId: string, problem: Problem) => call<{eventId: string; version: number}>('/events', 'POST', { eventId, problem }),
    read: (eventId: string) => call<Revision>(`/events/${eventId}`),
    readPlan: (eventId: string, version: number) => call<Revision>(`/events/${eventId}/plans/${version}`),
    submit: (eventId: string, request: SolveRequest) => call<Job>(`/events/${eventId}/solve`, 'POST', request),
    job: (eventId: string, jobId: string) => call<Job>(`/events/${eventId}/jobs/${jobId}`),
    async wait(initial: Job, onUpdate?: (job: Job) => void, signal?: AbortSignal) {
      let job = initial;
      const end = Date.now() + 240_000;
      while (!terminal.has(job.status)) {
        if (signal?.aborted) throw new DOMException('Polling cancelled', 'AbortError');
        if (Date.now() > end) throw new Error('Still processing; resume polling with the original job ID.');
        await new Promise<void>(resolve => setTimeout(resolve, 1500));
        job = await call<Job>(job.pollUrl);
        onUpdate?.(job);
      }
      return job;
    },
  };
}
