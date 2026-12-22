import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
/**
 * Queue horizon: freshness beats volume. A (channel, platform) target is FULL when it already holds >= dailyCap x horizonDays unpublished uploads
 * (default 7 days). Then nothing new is queued for it and - when EVERY target of a source is full - the source stops downloading new videos.
 * Never deletes or reschedules an existing job.
 */
export const horizonDays = (cfg: Config): number => { const v = Number((cfg.automation as { queueHorizonDays?: number }).queueHorizonDays ?? 7); return Number.isFinite(v) && v > 0 ? Math.min(60, Math.round(v)) : 0; }; // 0 = off
const OPEN = `('PUBLISHED','ANALYTICS_WAIT','ANALYZING','LEARNING','NEXT_CYCLE','FAILED','QC_FAILED','CANCELLED')`;
export const pendingFor = (store: Store, channelId: number, platform: string): number => store.get<{ n: number }>(`SELECT COUNT(*) n FROM uploads WHERE channel_id=? AND platform=? AND state NOT IN ${OPEN}`, channelId, platform)?.n ?? 0;
export function targetFull(store: Store, cfg: Config, channelId: number, platform: string, cap: number): { full: boolean; pending: number; limit: number; days: number } {
  const days = horizonDays(cfg); const limit = Math.max(1, cap) * days; const pending = pendingFor(store, channelId, platform);
  return { full: days > 0 && pending >= limit, pending, limit, days };
}

/** How far ahead a single upload may be scheduled: the queue horizon + 1 day (60 when the horizon is off). Prevents slots weeks away (2027 drift). */
export const slotWindowDays = (cfg: Config): number => { const d = horizonDays(cfg); return d > 0 ? d + 1 : 60; };
