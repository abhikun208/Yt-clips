import { existsSync, rmSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import type { Store } from '../db.ts';

/** Ids of a source plus its per-channel children (a YouTube channel source spawns child sources). */
export function sourceFamily(store: Store, id: number): number[] {
  return store.all<{ id: number }>(`SELECT id FROM sources WHERE id=? OR json_extract(COALESCE(meta_json,'{}'),'$.channelSource')=?`, id, id).map((r) => r.id);
}

/**
 * Owner removed a source: nothing of it may keep working. Stops (additively - nothing is deleted, finished clips/uploads stay):
 *  - the source stops being watched (status removed), its routes are disabled;
 *  - queued analyze/render jobs of its videos are cancelled, its un-rendered candidates parked, un-analysed videos parked.
 * A job that is RUNNING right now is skipped by the worker (sourceIsRemoved).
 */
export function stopSourceWork(store: Store, id: number): { routes: number; jobs: number; videos: number } {
  const ids = sourceFamily(store, id); if (!ids.length) return { routes: 0, jobs: 0, videos: 0 };
  const inList = ids.join(','); let routes = 0, jobs = 0, videos = 0;
  store.tx(() => {
    store.exec(`UPDATE sources SET status='removed' WHERE id IN (${inList})`);
    routes = store.exec(`UPDATE source_routes SET enabled=0 WHERE source_id IN (${inList}) AND enabled=1`).changes;
    for (const v of store.all<{ id: number }>(`SELECT id FROM videos WHERE source_id IN (${inList})`)) {
      jobs += store.exec(`UPDATE jobs SET state='CANCELLED', lease_until=NULL WHERE state IN ('PENDING','RETRY') AND (key=? OR key IN (SELECT 'render:'||id FROM candidates WHERE video_id=? AND status IN ('candidate','parked')))`, `analyze:${v.id}`, v.id).changes;
      store.exec(`UPDATE candidates SET status='parked' WHERE video_id=? AND status='candidate'`, v.id);
      videos += store.exec(`UPDATE videos SET state='PARKED' WHERE id=? AND state IN ('NEW','ANALYZING','ANALYZED')`, v.id).changes;
    }
  });
  return { routes, jobs, videos };
}

/** True when the video belongs to a removed source (the worker then skips its analyze/render instead of burning CPU). */
export function sourceIsRemoved(store: Store, videoId: number): boolean {
  return !!store.get(`SELECT 1 FROM videos v JOIN sources s ON s.id=v.source_id WHERE v.id=? AND s.status='removed'`, videoId);
}

/**
 * Owner removed a source AND wants its clips gone: every clip of the source family that was NEVER uploaded anywhere (no remote id) is deleted - its queued/unstarted
 * uploads, DB rows, rendered files, thumbnail and manifest (only inside `roots`) - exactly what the per-clip "Delete" button does. Clips that are already on a platform
 * keep their rows/history/receipts (the platform copy is the owner's to remove). Never touches the source video or other sources.
 */
export function discardSourceClips(store: Store, id: number, roots: string[]): { clips: number; kept: number; freedMb: number } {
  const ids = sourceFamily(store, id); if (!ids.length) return { clips: 0, kept: 0, freedMb: 0 };
  const inList = ids.join(','); const R = roots.map((r) => resolve(r) + sep); let clips = 0, kept = 0, freed = 0;
  const rows = store.all<{ id: number; cand: number; e: string | null; r: string | null; t: string | null; m: string | null }>(`SELECT c.id, c.candidate_id cand, c.edited_path e, c.raw_path r, c.thumbnail_path t, c.manifest_path m FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE v.source_id IN (${inList})`);
  for (const c of rows) {
    if (store.get('SELECT 1 FROM uploads WHERE clip_id=? AND (remote_id IS NOT NULL OR state IN (\'UPLOADING\',\'UPLOAD_VERIFYING\',\'PUBLISHED\'))', c.id)) { kept++; continue; }
    store.tx(() => { store.exec('DELETE FROM uploads WHERE clip_id=?', c.id); store.exec('DELETE FROM clips WHERE id=?', c.id); store.exec(`UPDATE candidates SET status='rejected' WHERE id=?`, c.cand); });
    for (const f of [c.e, c.r, c.t, c.m]) { if (!f) continue; const p = resolve(f); if (!R.some((x) => p.startsWith(x)) || !existsSync(p)) continue; try { freed += statSync(p).size / 1048576; rmSync(p, { force: true }); } catch { /* already gone */ } }
    clips++;
  }
  return { clips, kept, freedMb: Math.round(freed) };
}

/** Owner Dec 23: clips of sources that were removed earlier kept running. Sweep every removed source: unpublished clips + unstarted uploads + files go; published ones stay. */
export function sweepRemovedSourceClips(store: Store, roots: string[]): { sources: number; clips: number; kept: number; freedMb: number } {
  const ids = store.all<{ id: number }>(`SELECT id FROM sources WHERE status='removed'`).map((r) => r.id); let clips = 0, kept = 0, freedMb = 0;
  for (const id of ids) { stopSourceWork(store, id); const d = discardSourceClips(store, id, roots); clips += d.clips; kept += d.kept; freedMb += d.freedMb; }
  return { sources: ids.length, clips, kept, freedMb: Math.round(freedMb) };
}
