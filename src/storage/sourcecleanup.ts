import { existsSync, rmSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';

const DONE = ['PUBLISHED', 'ANALYTICS_WAIT', 'ANALYZING', 'LEARNING', 'NEXT_CYCLE'];

/**
 * OPT-IN (automation.deleteSourceAfterPublish). Deletes OUR copy in data/source_videos of a video once it is analysed, nothing is queued for it,
 * it has at least one clip and EVERY clip has a published upload. Never touches rendered clips, DB rows, tokens, or files outside data/source_videos.
 */
export function cleanupPublishedSources(store: Store, cfg: Config): { deleted: number; freedMB: number } {
  const root = resolve(cfg.dirs.sources) + sep; let deleted = 0, freed = 0;
  const vids = store.all<{ id: number; path: string }>(`SELECT id, path FROM videos WHERE state IN ('ANALYZED','DONE','PARKED') AND path IS NOT NULL AND path<>''`);
  for (const v of vids) {
    const p = resolve(v.path); if (!p.startsWith(root) || !existsSync(p)) continue;
    if (store.get(`SELECT 1 FROM jobs WHERE state IN ('PENDING','RETRY','RUNNING') AND (key='analyze:'||? OR key IN (SELECT 'render:'||id FROM candidates WHERE video_id=?))`, v.id, v.id)) continue;
    const clips = store.all<{ id: number }>(`SELECT cl.id FROM clips cl JOIN candidates c ON c.id=cl.candidate_id WHERE c.video_id=?`, v.id); if (!clips.length) continue;
    const allDone = clips.every((c) => { const u = store.all<{ state: string }>('SELECT state FROM uploads WHERE clip_id=?', c.id); return u.length > 0 && u.every((x) => DONE.includes(x.state)); });
    if (!allDone) continue;
    try { const sz = statSync(p).size; rmSync(p, { force: true }); deleted++; freed += sz / 1048576; store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, `src:deleted:${v.id}`, new Date().toISOString()); } catch { /* keep going */ }
  }
  return { deleted, freedMB: Math.round(freed) };
}
