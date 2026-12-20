/**
 * Owner-facing view of the internal job table. The DB keeps its own states (PENDING, RETRY, RUNNING, DONE, DEAD, CANCELLED) and nothing is renamed or migrated;
 * this pure module derives the 7 labels the owner reads: PENDING / PROCESSING / BLOCKED / RETRY_WAIT / FAILED / COMPLETED / CANCELLED, plus a failure CLASS
 * (so "quota", "auth" and "timeout" are never lumped together as one red line) and the next retry time.
 */
export type JobView = 'PENDING' | 'PROCESSING' | 'BLOCKED' | 'RETRY_WAIT' | 'FAILED' | 'COMPLETED' | 'CANCELLED';
export const JOB_VIEWS: JobView[] = ['PENDING', 'PROCESSING', 'BLOCKED', 'RETRY_WAIT', 'FAILED', 'COMPLETED', 'CANCELLED'];
export type ErrorClass = 'quota' | 'rate_limit' | 'auth' | 'timeout' | 'network' | 'invalid_response' | 'missing_file' | 'chunk_gone' | 'tool_missing' | 'unknown';

export interface JobRow { id: number; kind: string; key: string; state: string; attempts: number; run_after: number; last_error: string | null; updated_at?: string }

/** Order matters: the most specific signal first. Plain substring/regex on the stored error text; no network, no guessing beyond the text. */
export function classifyError(msg: string | null | undefined): ErrorClass | null {
  const m = (msg ?? '').trim(); if (!m) return null;
  if (/^live chunk missing:/i.test(m)) return 'chunk_gone';
  if (/ENOENT|no such file|file (is )?missing|not found on disk/i.test(m)) return 'missing_file';
  if (/quota|resource_exhausted|exceeded your|daily limit|billing/i.test(m)) return 'quota';
  if (/\b429\b|rate.?limit|too many requests/i.test(m)) return 'rate_limit';
  if (/\b40[13]\b|invalid_grant|unauthori[sz]ed|forbidden|api key|auth_revoked|token (expired|invalid)|permission/i.test(m)) return 'auth';
  if (/timed? ?out|timeout|ETIMEDOUT|deadline/i.test(m)) return 'timeout';
  if (/ECONN|ENOTFOUND|EAI_AGAIN|network|socket|fetch failed|\b5\d\d\b/i.test(m)) return 'network';
  if (/invalid json|unexpected token|schema|parse|empty (response|output)|no (title|candidates)/i.test(m)) return 'invalid_response';
  if (/command not found|ffmpeg.*not (found|installed)|yt-dlp.*not (found|installed)/i.test(m)) return 'tool_missing';
  return 'unknown';
}

export interface JobSummary { id: number; kind: string; key: string; view: JobView; internal: string; attempts: number; errorClass: ErrorClass | null; error: string | null; nextRetryAt: number | null; updatedAt: string | null }

/** `paused`: the circuit breaker is open - heavy jobs wait (BLOCKED), light 'meta' jobs still run. */
export function jobView(j: JobRow, now: number, paused = false): JobSummary {
  let view: JobView; const waiting = j.run_after > now;
  switch (j.state) {
    case 'RUNNING': view = 'PROCESSING'; break;
    case 'DONE': view = 'COMPLETED'; break;
    case 'DEAD': view = 'FAILED'; break;
    case 'CANCELLED': view = 'CANCELLED'; break;
    case 'RETRY': view = waiting ? 'RETRY_WAIT' : paused && j.kind !== 'meta' ? 'BLOCKED' : 'PENDING'; break;
    default: view = waiting ? 'RETRY_WAIT' : paused && j.kind !== 'meta' ? 'BLOCKED' : 'PENDING';
  }
  const failing = view === 'FAILED' || view === 'RETRY_WAIT' || view === 'BLOCKED';
  return { id: j.id, kind: j.kind, key: j.key, view, internal: j.state, attempts: j.attempts, errorClass: failing || j.last_error ? classifyError(j.last_error) : null, error: j.last_error, nextRetryAt: view === 'RETRY_WAIT' ? j.run_after : null, updatedAt: j.updated_at ?? null };
}

export function countViews(rows: JobSummary[]): Record<JobView, number> {
  const c = Object.fromEntries(JOB_VIEWS.map((v) => [v, 0])) as Record<JobView, number>; for (const r of rows) c[r.view]++; return c;
}
