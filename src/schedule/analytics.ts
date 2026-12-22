import type { Store } from '../db.ts';
import { hourIn, planSlots, type HourStat, type SchedConfig } from './scheduler.ts';

/** Minimal RFC4180-ish CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let q = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (q) { if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; } else cur += c;
  }
  row.push(cur); if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const ALIASES: Record<string, string[]> = {
  published_at: ['published_at', 'publishedat', 'video publish time', 'publish time', 'published', 'date', 'datetime'],
  views: ['views', 'view', 'video views'],
  avg_view_pct: ['avg_view_pct', 'average percentage viewed (%)', 'average percentage viewed', 'avg view %'],
  ctr: ['ctr', 'impressions click-through rate (%)', 'click-through rate'],
  platform: ['platform'],
};
const num = (s: string | undefined) => { if (s === undefined) return null; const n = Number(s.replace(/[,%\s]/g, '')); return Number.isFinite(n) && s.trim() !== '' ? n : null; };

export interface ImportResult { imported: number; skipped: { line: number; reason: string }[] }
/**
 * Import rows the OWNER supplies (e.g. a CSV they exported). Needs a timestamp WITH time-of-day and a views number;
 * date-only rows are skipped because they carry no hour information (can't inform an hour-of-day schedule).
 * Re-importing the same (platform, published_at) updates the row (idempotent).
 */
export function importAnalyticsCsv(store: Store, csv: string, defaultPlatform = 'youtube_shorts'): ImportResult {
  const rows = parseCsv(csv); if (rows.length < 2) return { imported: 0, skipped: [{ line: 1, reason: 'no data rows' }] };
  const head = rows[0]!.map((h) => h.trim().toLowerCase()); const idx: Record<string, number> = {};
  for (const [k, names] of Object.entries(ALIASES)) { const i = head.findIndex((h) => names.includes(h)); if (i >= 0) idx[k] = i; }
  if (idx.published_at === undefined || idx.views === undefined) throw new Error('invalid CSV: need columns published_at and views');
  const out: ImportResult = { imported: 0, skipped: [] };
  rows.slice(1).forEach((r, n) => {
    const line = n + 2; const when = (r[idx.published_at!] ?? '').trim(); const views = num(r[idx.views!]);
    const t = Date.parse(when);
    if (!when || Number.isNaN(t)) return void out.skipped.push({ line, reason: 'bad published_at' });
    if (!/\d{1,2}:\d{2}/.test(when)) return void out.skipped.push({ line, reason: 'published_at has no time of day' });
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(when)) return void out.skipped.push({ line, reason: 'published_at needs a timezone offset (e.g. 2026-10-01T18:30:00+05:30 or ...Z)' });
    if (views === null || views < 0) return void out.skipped.push({ line, reason: 'bad views' });
    const platform = (idx.platform !== undefined ? (r[idx.platform] ?? '').trim() : '') || defaultPlatform;
    store.exec(`INSERT INTO analytics(platform, published_at, views, avg_view_pct, ctr, note) VALUES (?,?,?,?,?, 'csv')
      ON CONFLICT(platform, published_at) DO UPDATE SET views=excluded.views, avg_view_pct=excluded.avg_view_pct, ctr=excluded.ctr`,
      platform, new Date(t).toISOString(), views, idx.avg_view_pct !== undefined ? num(r[idx.avg_view_pct]) : null, idx.ctr !== undefined ? num(r[idx.ctr]) : null);
    out.imported++;
  });
  return out;
}

/** Hour-of-day evidence from stored analytics rows, bucketed in the owner's timezone. */
export function hourStats(store: Store, tz: string, platform?: string, channelId?: number): HourStat[] {
  const where = ['views IS NOT NULL']; const args: (string | number)[] = [];
  if (platform) { where.push('platform=?'); args.push(platform); }
  if (channelId !== undefined) { where.push('channel_id=?'); args.push(channelId); }
  const rows = store.all<{ published_at: string; views: number }>(`SELECT published_at, views FROM analytics WHERE ${where.join(' AND ')}`, ...args);
  const m = new Map<number, HourStat>();
  for (const r of rows) { const h = hourIn(tz, new Date(r.published_at)); const s = m.get(h) ?? { hour: h, views: 0, samples: 0 }; s.views += r.views; s.samples++; m.set(h, s); }
  return [...m.values()].sort((a, b) => a.hour - b.hour);
}

/**
 * Plan slots using stored evidence; `basis` says whether it was measured or the baseline.
 * With `channelId`: caps/min-gap count only THAT channel's uploads, hours come from THAT channel's analytics (falls back to all
 * channels' evidence while the channel has too few samples), and other channels' slots are kept `staggerMinutes` apart.
 */
/** below this many future-scheduled uploads the planner goes ASAP */
export const ASAP_QUEUE_DEPTH = 5;
export function planFromStore(store: Store, o: { n: number; tz: string; cfg: SchedConfig; from?: Date; platform?: string; channelId?: number; asap?: boolean; /** search window for a free slot in days (default 60); the publish service passes the queue horizon so a slot never lands weeks away */ maxDays?: number }) {
  const rows = store.all<{ scheduled_at: string; channel_id: number | null; platform: string }>(`SELECT scheduled_at, channel_id, platform FROM uploads WHERE scheduled_at IS NOT NULL AND state IN ('SCHEDULED_OR_APPROVED','PUBLISHED','UNLISTED_VERIFIED')`).filter((r) => !o.platform || r.platform === o.platform); // an account's day cap / min gap count only ITS OWN platform: a YouTube post must not push the same channel's Facebook/Instagram post hours later
  const toD = (r: { scheduled_at: string }) => new Date(r.scheduled_at);
  const ok = (d: Date) => !Number.isNaN(d.getTime());
  const mine = o.channelId === undefined ? rows : rows.filter((r) => r.channel_id === o.channelId);
  const others = o.channelId === undefined ? [] : rows.filter((r) => r.channel_id !== o.channelId).map(toD).filter(ok);
  let stats = hourStats(store, o.tz, o.platform, o.channelId);
  if (o.channelId !== undefined && stats.reduce((a, s) => a + s.samples, 0) < 8) stats = hourStats(store, o.tz, o.platform);
  const from = o.from ?? new Date();
  const depth = mine.map(toD).filter((d) => ok(d) && d.getTime() > from.getTime()).length; // future-scheduled jobs of this account+platform
  const asap = o.asap ?? depth < ASAP_QUEUE_DEPTH; // thin queue => upload the next clip right away (within cap/gap/quiet hours)
  return { samples: stats.reduce((a, s) => a + s.samples, 0), slots: planSlots(o.n, { from, tz: o.tz, cfg: o.cfg, stats, existing: mine.map(toD).filter(ok), others, asap, maxDays: o.maxDays }) };
}

/**
 * Plan ONE slot and reserve it (write uploads.scheduled_at) inside a single BEGIN IMMEDIATE transaction. Two overlapping ticks (or two
 * processes on the same DB) can therefore never pick the same slot: the second one sees the first one's reservation. null = no slot.
 */
export function reserveSlot(store: Store, uploadId: number, o: Omit<Parameters<typeof planFromStore>[1], 'n'>): Date | null {
  return store.tx(() => { const at = planFromStore(store, { ...o, n: 1 }).slots[0]?.at ?? null; if (at) store.exec('UPDATE uploads SET scheduled_at=?, updated_at=datetime(\'now\') WHERE id=?', at.toISOString(), uploadId); return at; });
}
