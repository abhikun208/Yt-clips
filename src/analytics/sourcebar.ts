/** Low-view autopsy per SOURCE: a source whose published clips keep getting far fewer views than the account's other clips only feeds the rotation with its best clips (higher VPS bar).
 *  Heuristic and honest: needs >= MIN_SRC measured clips (>= 48 h old) for the source and >= MIN_ALL overall; bar 80 when the source median < 50% of the overall median, released again at >= 80%.
 *  Stored in kv `srcbar` ({sourceId: bar}); the SourceRotationEngine reads it. Never deletes or disables anything. */
import type { Store } from '../db.ts';
import { collectObservations } from './learn.ts';

export const MIN_SRC = 5, MIN_ALL = 12, LOW = 0.5, RECOVER = 0.8, RAISED_BAR = 80;
const median = (a: number[]): number => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
export const readSourceBars = (store: Store): Record<number, number> => { try { const j = JSON.parse(store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', 'srcbar')?.v ?? '{}') as Record<string, number>; const o: Record<number, number> = {}; for (const [k, v] of Object.entries(j)) o[Number(k)] = v; return o; } catch { return {}; } };

export function learnSourceBars(store: Store, now = Date.now()): { raised: { sourceId: number; n: number; ratio: number }[]; released: number[]; skipped: string } {
  const obs = collectObservations(store, now); if (obs.length < MIN_ALL) return { raised: [], released: [], skipped: `NO EVIDENCE YET: ${obs.length}/${MIN_ALL} measured clips` };
  const src = new Map(store.all<{ id: number; sid: number | null }>(`SELECT u.id, v.source_id sid FROM uploads u JOIN clips c ON c.id=u.clip_id JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id`).map((r) => [r.id, r.sid]));
  const all = median(obs.map((o) => o.views)); if (!(all > 0)) return { raised: [], released: [], skipped: 'overall median views is 0' };
  const by = new Map<number, number[]>(); for (const o of obs) { const sid = src.get(o.uploadId); if (sid != null) by.set(sid, [...(by.get(sid) ?? []), o.views]); }
  const cur = readSourceBars(store); const next: Record<number, number> = { ...cur }; const raised: { sourceId: number; n: number; ratio: number }[] = []; const released: number[] = [];
  for (const [sid, v] of by) { if (v.length < MIN_SRC) continue; const ratio = median(v) / all; if (ratio < LOW && next[sid] !== RAISED_BAR) { next[sid] = RAISED_BAR; raised.push({ sourceId: sid, n: v.length, ratio: +ratio.toFixed(2) }); } else if (ratio >= RECOVER && next[sid] != null) { delete next[sid]; released.push(sid); } }
  if (raised.length || released.length) store.exec(`INSERT INTO kv(k,v) VALUES('srcbar',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, JSON.stringify(next));
  return { raised, released, skipped: '' };
}
