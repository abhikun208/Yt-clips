import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { planFromStore } from '../schedule/analytics.ts';
import { scheduleFor, type Channel } from '../channels.ts';

/**
 * Per-account upload pause (e.g. YouTube `uploadLimitExceeded`). One kv row per account+platform, so a limit on one channel never
 * blocks other channels or platforms. The pause keeps every clip's state + media; pending uploads are re-planned after the resume time.
 */
export interface Pause { until: number; kind: string; reason: string; at: number; hits: number; channelId: number; platform: string; channelName: string }
const key = (channelId: number, platform: string): string => `pause:${channelId}:${platform}`;

export function getPause(store: Store, channelId: number, platform: string, now: number = Date.now()): Pause | null {
  const raw = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', key(channelId, platform))?.v; if (!raw) return null;
  try { const p = JSON.parse(raw) as Pause; return p.until > now ? p : null; } catch { return null; }
}
export function listPauses(store: Store, now: number = Date.now()): Pause[] {
  const out: Pause[] = [];
  for (const r of store.all<{ v: string }>(`SELECT v FROM kv WHERE k LIKE 'pause:%'`)) { try { const p = JSON.parse(r.v) as Pause; if (p.until > now) out.push(p); } catch { /* ignore */ } }
  return out.sort((a, b) => a.until - b.until);
}
export function clearPause(store: Store, channelId: number, platform: string): void { store.exec('DELETE FROM kv WHERE k=?', key(channelId, platform)); }

/**
 * Safe resume time when the exact reset is unknown (YouTube does not publish it): a configurable cooldown that grows when the limit is hit again soon
 * (12h -> 24h -> 48h, capped) so a retry storm / infinite loop is impossible. The hit counter forgets after 3 days without a hit.
 */
export function cooldownMs(cfg: Config, prevHits: number): number {
  const base = Math.max(1, cfg.automation.uploadLimitCooldownHours ?? 12) * 3600_000; const cap = Math.max(base, (cfg.automation.uploadLimitMaxCooldownHours ?? 48) * 3600_000);
  return Math.min(cap, base * 2 ** Math.min(prevHits, 4));
}
export function setUploadLimitPause(store: Store, cfg: Config, ch: Channel, platform: string, reason: string, now: number = Date.now()): Pause {
  const prev = (() => { const raw = store.get<{ v: string }>('SELECT v FROM kv WHERE k=?', key(ch.id, platform))?.v; try { const p = raw ? JSON.parse(raw) as Pause : null; return p && now - p.at < 3 * 86_400_000 ? p : null; } catch { return null; } })();
  if (prev && prev.until > now) return prev; // already paused: keep the original resume time (no silent extension)
  const hits = (prev?.hits ?? 0) + 1;
  const p: Pause = { until: now + cooldownMs(cfg, hits - 1), kind: 'upload_limit', reason: reason.slice(0, 200), at: now, hits, channelId: ch.id, platform, channelName: ch.name };
  store.exec('INSERT INTO kv(k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', key(ch.id, platform), JSON.stringify(p)); return p;
}

/** Move every not-yet-published upload of this account+platform that is planned before the resume time to the next free slots after it. State/media untouched. */
export function rescheduleAfterPause(store: Store, cfg: Config, ch: Channel, platform: string, until: number): number {
  const rows = store.all<{ id: number }>(`SELECT id FROM uploads WHERE COALESCE(channel_id,0)=? AND platform=? AND state IN ('SCHEDULED_OR_APPROVED','UNLISTED_VERIFIED') AND scheduled_at IS NOT NULL AND scheduled_at < ? ORDER BY scheduled_at, id`, ch.id, platform, new Date(until).toISOString());
  if (!rows.length) return 0;
  const sc = scheduleFor(cfg, ch, platform);
  return store.tx(() => {
    for (const r of rows) store.exec('UPDATE uploads SET scheduled_at=NULL WHERE id=?', r.id); // free their old slots so they do not block the planner
    const slots = planFromStore(store, { n: rows.length, tz: sc.timezone ?? cfg.timezone, cfg: sc, from: new Date(until), platform, channelId: ch.id }).slots;
    let n = 0; for (let i = 0; i < rows.length && i < slots.length; i++) { store.exec(`UPDATE uploads SET scheduled_at=?, error=?, updated_at=datetime('now') WHERE id=?`, new Date(slots[i]!.at).toISOString(), `Upload limit - ${new Date(slots[i]!.at).toISOString()} par re-planned`, rows[i]!.id); n++; }
    return n;
  });
}
export const fmtIST = (ms: number, tz = 'Asia/Kolkata'): string => new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(ms));
