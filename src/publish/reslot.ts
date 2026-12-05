import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { listChannels, scheduleFor } from '../channels.ts';
import { planFromStore } from '../schedule/analytics.ts';

/**
 * Pull far-future jobs forward. Only jobs that are NOT on the platform yet (QC_PASSED / UPLOAD_PENDING / UNLISTED_VERIFIED / SCHEDULED_OR_APPROVED, i.e. the time lives only in our DB) are
 * re-planned with the normal planner (per-day cap, min gap, quiet hours, IST). Nothing is deleted, only `scheduled_at` changes, and only EARLIER than before.
 * Jobs already scheduled on the platform (state PUBLISHED with a future time) are reported, not touched: moving them needs a videos.update call.
 * dry-run is the default: the plan is computed inside a transaction that is rolled back.
 */
export interface ReslotMove { uploadId: number; channel: string; platform: string; from: string; to: string }
export function reslotFarFuture(store: Store, cfg: Config, o: { apply?: boolean; horizonDays?: number; now?: Date } = {}): { applied: boolean; horizonDays: number; moves: ReslotMove[]; onPlatformFuture: number; farFutureByState: Record<string, number>; note: string } {
  const now = o.now ?? new Date(); const horizon = o.horizonDays ?? 3; const limit = new Date(now.getTime() + horizon * 86_400_000).toISOString();
  const moves: ReslotMove[] = []; const STOP = new Error('dry-run rollback');
  const run = () => {
    for (const ch of listChannels(store)) for (const platform of cfg.automation.platforms) {
      const main = ch.slug === 'main';
      const rows = store.all<{ id: number; scheduled_at: string }>(`SELECT id, scheduled_at FROM uploads WHERE platform=? AND state IN ('QC_PASSED','UPLOAD_PENDING','UNLISTED_VERIFIED','SCHEDULED_OR_APPROVED') AND scheduled_at IS NOT NULL AND scheduled_at > ? AND (channel_id=? ${main ? 'OR channel_id IS NULL' : ''}) ORDER BY scheduled_at, id`, platform, limit, ch.id);
      if (!rows.length) continue;
      store.exec(`UPDATE uploads SET scheduled_at=NULL WHERE id IN (${rows.map(() => '?').join(',')})`, ...rows.map((r) => r.id)); // free their slots so the planner can reuse the near days
      const sch = scheduleFor(cfg, ch, platform);
      const slots = planFromStore(store, { n: rows.length, tz: sch.timezone ?? cfg.timezone, cfg: sch, from: now, platform, channelId: ch.id, asap: false }).slots;
      rows.forEach((r, i) => { const s = slots[i]?.at.toISOString(); const to = s && s < r.scheduled_at ? s : r.scheduled_at; store.exec('UPDATE uploads SET scheduled_at=?, updated_at=datetime(\'now\') WHERE id=?', to, r.id); if (to !== r.scheduled_at) { moves.push({ uploadId: r.id, channel: ch.slug, platform, from: r.scheduled_at, to }); store.logState('upload', r.id, null, 'RESLOT', `scheduled_at ${r.scheduled_at} -> ${to}`); } });
    }
  };
  if (o.apply) store.tx(run); else { try { store.tx(() => { run(); throw STOP; }); } catch (e) { if (e !== STOP) throw e; } }
  const onPlatformFuture = store.get<{ n: number }>(`SELECT COUNT(*) n FROM uploads WHERE state='PUBLISHED' AND scheduled_at > ?`, limit)?.n ?? 0;
  const farFutureByState = Object.fromEntries(store.all<{ state: string; n: number }>(`SELECT state, COUNT(*) n FROM uploads WHERE scheduled_at IS NOT NULL AND scheduled_at > ? GROUP BY state`, limit).map((x) => [x.state, x.n]));
  const note = onPlatformFuture ? `${onPlatformFuture} jobs are already scheduled ON the platform (state PUBLISHED + future publishAt): reslot does not touch them (moving them needs a videos.update call per video).` : 'no platform-side future jobs';
  return { applied: !!o.apply, horizonDays: horizon, moves, onPlatformFuture, farFutureByState, note };
}
