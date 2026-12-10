import { readSourceBars } from '../analytics/sourcebar.ts';
import type { Store } from '../db.ts';
import { info } from '../util/log.ts';

/**
 * SourceRotationEngine - independent of WHERE a clip may go (the routing matrix decides that); it only decides WHICH routed source's clip an account gets next.
 *  - per account (+platform) pointer: S1 -> S2 -> S3 -> S1 ... persisted in kv, survives restarts
 *  - every source takes a turn once per round (even distribution); inside its turn it offers its BEST clip (highest VPS, ties: oldest) - quality-weighted
 *  - a source with no eligible clip is skipped (the turn goes to the next source); a source whose best clip is below `minVps` is skipped as long as another source has a good one
 *    (if every source is weak the best weak clip still goes: the queue never stalls)
 *  - duplicate protection is the caller's candidate filter (a clip never goes to the same account twice); every decision is logged for audit
 */
export interface RotCand { clipId: number; sourceId: number; vps: number }
export interface RotState { last?: number; served: number[] }
export interface RotDecision { pick: RotCand | null; state: RotState; skipped: { sourceId: number; why: string }[]; newRound: boolean }
export function rotate(cands: RotCand[], sources: number[], st: RotState, o: { minVps?: number; srcBar?: Record<number, number> } = {}): RotDecision {
  const skipped: { sourceId: number; why: string }[] = []; const best = new Map<number, RotCand>();
  for (const c of [...cands].sort((a, b) => b.vps - a.vps || a.clipId - b.clipId)) if (!best.has(c.sourceId)) best.set(c.sourceId, c);
  for (const s of sources) if (!best.has(s)) skipped.push({ sourceId: s, why: 'no eligible clip' });
  const live = [...best.keys()]; if (!live.length) return { pick: null, state: st, skipped, newRound: false };
  const bar = o.minVps ?? 0; const sb = o.srcBar ?? {}; const barOf = (s: number): number => Math.max(bar, sb[s] ?? 0); const good = live.filter((s) => best.get(s)!.vps >= barOf(s)); const pool = good.length ? good : live;
  if (good.length) for (const s of live) if (!good.includes(s)) skipped.push({ sourceId: s, why: `best clip VPS ${Math.round(best.get(s)!.vps)} < ${barOf(s)}${(sb[s] ?? 0) > bar ? ' (low-view source)' : ''}` });
  let served = new Set(st.served); let newRound = false; const circ = (ids: number[]): number[] => { const a = [...ids].sort((x, y) => x - y); const i = st.last === undefined ? 0 : a.findIndex((v) => v > st.last!); return i <= 0 ? a : [...a.slice(i), ...a.slice(0, i)]; };
  let todo = circ(pool.filter((s) => !served.has(s))); if (!todo.length) { served = new Set(); newRound = true; todo = circ(pool); }
  const s = todo[0]!; served.add(s); return { pick: best.get(s)!, state: { last: s, served: [...served] }, skipped, newRound };
}
const key = (account: string, platform: string) => `rot:${account}:${platform}`;
export function loadRot(store: Store, account: string, platform: string): RotState { try { const r = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', key(account, platform))?.v; const j = r ? (JSON.parse(r) as RotState) : null; return j && Array.isArray(j.served) ? j : { served: [] }; } catch { return { served: [] }; } }
export function rotationPick(store: Store, account: string, platform: string, cands: RotCand[], sources: number[], o: { minVps?: number } = {}): RotCand | null {
  const d = rotate(cands, sources, loadRot(store, account, platform), { ...o, srcBar: readSourceBars(store) });
  if (d.pick) store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, key(account, platform), JSON.stringify(d.state));
  const entry = { at: new Date().toISOString(), account, platform, picked: d.pick ? `${d.pick.sourceId}:${d.pick.clipId}` : null, vps: d.pick ? Math.round(d.pick.vps) : null, newRound: d.newRound, skipped: d.skipped.map((x) => `${x.sourceId} (${x.why})`) };
  if (d.pick || d.skipped.length) { logRot(store, entry); info('rotation', entry); }
  return d.pick;
}
/** audit trail: the last 300 rotation decisions (kv ring) - `node src/cli.ts rotation-log` */
export function logRot(store: Store, e: Record<string, unknown>): void { try { const r = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'rot:log')?.v; const a = r ? (JSON.parse(r) as unknown[]) : []; a.push(e); store.exec(`INSERT INTO kv(k,v) VALUES('rot:log',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, JSON.stringify(a.slice(-300))); } catch { /* audit is best effort */ } }
export const readRotLog = (store: Store): Record<string, unknown>[] => { try { return JSON.parse(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'rot:log')?.v ?? '[]') as Record<string, unknown>[]; } catch { return []; } };
