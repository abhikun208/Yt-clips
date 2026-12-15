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
