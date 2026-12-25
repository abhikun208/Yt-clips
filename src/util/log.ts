// Structured logger with secret redaction. Never log tokens/keys.
const SECRET_KEYS = /(token|secret|password|api[_-]?key|authorization|cookie|refresh)/i;
const SECRET_VALUE = /(ya29\.[\w-]+|AIza[\w-]{20,}|sk-[\w-]{16,}|Bearer\s+[\w.-]+)/g;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth]';
  if (typeof value === 'string') return value.replace(SECRET_VALUE, '[REDACTED]');
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

export type Level = 'debug' | 'info' | 'warn' | 'error';
/** Log lines newer than `seq` (for delta streaming). */
export const logsSince = (seq: number, max = 100) => RING.filter((x) => x.seq > seq).slice(-max);
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Last lines kept in memory (already redacted) for the dashboard's live activity view. */
const RING: { seq: number; t: string; level: Level; msg: string; ctx?: unknown }[] = [];
let SEQ = 0;
const SEEN = new Map<string, number>();
export const recentLogs = (n = 60, minLevel: Level = 'info') => RING.filter((x) => ORDER[x.level] >= ORDER[minLevel]).slice(-n);

export function log(level: Level, msg: string, ctx?: Record<string, unknown>): void {
  const min = (process.env.LOG_LEVEL as Level | undefined) ?? 'info';
  if (ORDER[level] < (ORDER[min] ?? 20)) return;
  if (!process.env.NODE_TEST_CONTEXT && level !== 'error') { // owner Dec 24: the same line every 5 s (e.g. "Channel busy") buried the useful log -> identical info/warn lines are shown once per 10 min
    const k = level + '|' + msg + '|' + JSON.stringify(ctx ?? {}); const now = Date.now(), prev = SEEN.get(k); if (prev && now - prev < 600_000) return; SEEN.set(k, now); if (SEEN.size > 500) for (const [kk, v] of SEEN) if (now - v > 600_000) SEEN.delete(kk);
  }
  const rec = { seq: ++SEQ, t: new Date().toISOString(), level, msg, ...(ctx ? { ctx: redact(ctx) } : {}) }; RING.push(rec); if (RING.length > 300) RING.splice(0, RING.length - 300);
  const line = prettyOn() ? pretty(rec) : JSON.stringify(rec);
  (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(line + '\n');
}
export const info = (m: string, c?: Record<string, unknown>) => log('info', m, c);
export const warn = (m: string, c?: Record<string, unknown>) => log('warn', m, c);
export const error = (m: string, c?: Record<string, unknown>) => log('error', m, c);

/** Human-readable console lines on a terminal (Termux): `13:42:44 INFO  job start  kind=analyze key=analyze:57`. LOG_FORMAT=json forces the old JSON lines; non-TTY (files, tests) stays JSON. */
export const prettyOn = (env: NodeJS.ProcessEnv = process.env, tty: boolean = !!process.stdout.isTTY): boolean => env.LOG_FORMAT === 'pretty' || (env.LOG_FORMAT !== 'json' && tty);
export function pretty(r: { t: string; level: string; msg: string; ctx?: unknown }): string {
  const d = new Date(r.t); const hh = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  const kv = r.ctx && typeof r.ctx === 'object' ? Object.entries(r.ctx as Record<string, unknown>).map(([k, v]) => { const t = typeof v === 'string' ? v : JSON.stringify(v); return `${k}=${(t ?? '').length > 110 ? (t ?? '').slice(0, 110) + '…' : t}`; }).join(' ') : '';
  const lv = r.level === 'error' ? 'ERROR' : r.level === 'warn' ? 'WARN ' : r.level === 'debug' ? 'DEBUG' : 'INFO ';
  return `${hh} ${lv} ${r.msg}${kv ? '  ' + kv : ''}`;
}
