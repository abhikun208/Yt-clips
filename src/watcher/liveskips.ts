import type { Store } from '../db.ts';

/**
 * Why a live stream / live chunk did NOT turn into clips. Every row is written at the place that actually skipped it, with the
 * real reason that code had in hand (probe error text, ffmpeg message, exception text, retention verdict). Additive table `live_skips`.
 * Same (source, video, code, detail) within 30 min only bumps `count`, so a 30 s poll cannot flood it.
 */
export const SKIP_LABELS: Record<string, string> = {
  check_error: 'Stream check fail (yt-dlp probe error)',
  cap_exceeded: 'Live storage cap full',
  chunk_record_failed: 'Chunk record nahi hua',
  chunk_too_small: 'Chunk bahut chhota (< 200 KB)',
  ingest_failed: 'Chunk ingest/probe fail',
  duplicate: 'Duplicate chunk (pehle se maujood)',
  chunk_missing: 'Chunk file gayab',
  discarded: 'Retention ne chunk hataya',
  live_hourly_budget: 'Live hourly upload limit poori',
  no_route: 'Route nahi (blocked)',
  source_blocked: 'Source policy ne roka',
};

export function recordLiveSkip(store: Store, s: { sourceId?: number | null; videoId?: number | null; code: string; detail?: string }): void {
  try {
    const sid = s.sourceId ?? null, vid = s.videoId ?? null, detail = (s.detail ?? '').slice(0, 300);
    const hit = store.get<{ id: number }>(`SELECT id FROM live_skips WHERE COALESCE(source_id,0)=COALESCE(?,0) AND COALESCE(video_id,0)=COALESCE(?,0) AND code=? AND COALESCE(detail,'')=? AND last_at > datetime('now','-30 minutes')`, sid, vid, s.code, detail);
    if (hit) store.exec(`UPDATE live_skips SET count=count+1, last_at=datetime('now') WHERE id=?`, hit.id);
    else store.exec(`INSERT INTO live_skips(source_id, video_id, code, detail) VALUES (?,?,?,?)`, sid, vid, s.code, detail || null);
  } catch { /* diagnostics must never break the live loop */ }
}

export interface LiveSkipReport { total: number; byReason: { code: string; label: string; count: number }[]; recent: { at: string; sourceId: number | null; source: string | null; videoId: number | null; code: string; label: string; detail: string; count: number }[] }
export function liveSkipReport(store: Store, limit = 40): LiveSkipReport {
  const rows = store.all<{ id: number; source_id: number | null; video_id: number | null; code: string | null; detail: string | null; count: number; last_at: string }>(`SELECT id, source_id, video_id, code, detail, count, last_at FROM live_skips ORDER BY last_at DESC, id DESC`);
  const lab = (c: string | null): { code: string; label: string } => (c && c.trim() ? { code: c, label: SKIP_LABELS[c] ?? c } : { code: 'unknown', label: 'Unknown reason' });
  const by = new Map<string, { code: string; label: string; count: number }>(); let total = 0;
  for (const r of rows) { const l = lab(r.code); total += r.count; const e = by.get(l.code) ?? { ...l, count: 0 }; e.count += r.count; by.set(l.code, e); }
  const title = (id: number | null): string | null => { if (id == null) return null; const x = store.get<{ t: string | null; u: string }>('SELECT title AS t, uri AS u FROM sources WHERE id=?', id); return x ? (x.t || x.u) : null; };
  return { total, byReason: [...by.values()].sort((a, b) => b.count - a.count), recent: rows.slice(0, limit).map((r) => { const l = lab(r.code); return { at: r.last_at, sourceId: r.source_id, source: title(r.source_id), videoId: r.video_id, code: l.code, label: l.label, detail: r.detail ?? '', count: r.count }; }) };
}
