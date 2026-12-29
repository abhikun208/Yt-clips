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
    if (store.get(`SELECT 1 FROM jobs WHERE state IN ('PENDING','RETRY','RUNNING') AND (key='analyze:'||CAST(? AS INTEGER) OR key IN (SELECT 'render:'||id FROM candidates WHERE video_id=?))`, v.id, v.id)) continue;
    const clips = store.all<{ id: number }>(`SELECT cl.id FROM clips cl JOIN candidates c ON c.id=cl.candidate_id WHERE c.video_id=?`, v.id); if (!clips.length) continue;
    const allDone = clips.every((c) => { const u = store.all<{ state: string }>('SELECT state FROM uploads WHERE clip_id=?', c.id); return u.length > 0 && u.every((x) => DONE.includes(x.state)); });
    if (!allDone) continue;
    try { const sz = statSync(p).size; rmSync(p, { force: true }); deleted++; freed += sz / 1048576; store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, `src:deleted:${v.id}`, new Date().toISOString()); } catch { /* keep going */ }
  }
  return { deleted, freedMB: Math.round(freed) };
}

/**
 * OPT-IN (automation.deleteClipsAfterPublish, default OFF). Deletes the rendered clip files (raw_path/edited_path) once EVERY upload of the clip is
 * published (state in DONE) and the last update is older than the grace window. Only files inside the configured clip folders; thumbnails, manifests,
 * DB rows, source videos and anything unpublished are never touched. `dryRun` only reports.
 */
export function cleanupPublishedClips(store: Store, cfg: Config, o: { dryRun?: boolean; now?: number } = {}): { deleted: number; freedMB: number; files: string[] } {
  const roots = [cfg.dirs.rawClips, cfg.dirs.editedShorts].map((d) => resolve(d) + sep); const graceMs = Math.max(1, cfg.automation.deleteClipsGraceHours ?? 24) * 3600_000; const now = o.now ?? Date.now();
  let deleted = 0, freed = 0; const files: string[] = [];
  const rows = store.all<{ id: number; raw_path: string | null; edited_path: string | null }>(`SELECT id, raw_path, edited_path FROM clips WHERE (COALESCE(edited_path,'')<>'' OR COALESCE(raw_path,'')<>'') AND NOT EXISTS (SELECT 1 FROM candidates k JOIN videos v ON v.id=k.video_id JOIN sources s ON s.id=v.source_id WHERE k.id=clips.candidate_id AND s.kind='local')`);
  for (const c of rows) {
    const ups = store.all<{ state: string; t: string }>('SELECT state, updated_at t FROM uploads WHERE clip_id=?', c.id);
    if (!ups.length || !ups.every((u) => DONE.includes(u.state))) continue;
    if (ups.some((u) => now - Date.parse(u.t.replace(' ', 'T') + 'Z') < graceMs)) continue;
    for (const f of [c.edited_path, c.raw_path]) {
      if (!f) continue; const p = resolve(f); if (!roots.some((r) => p.startsWith(r)) || !existsSync(p)) continue;
      try { const sz = statSync(p).size; if (!o.dryRun) rmSync(p, { force: true }); deleted++; freed += sz / 1048576; files.push(p); } catch { /* keep going */ }
    }
    if (!o.dryRun && files.length) store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, `clip:files_deleted:${c.id}`, new Date(now).toISOString());
  }
  return { deleted, freedMB: Math.round(freed), files };
}

const DEAD = ['CANCELLED', 'FAILED', 'QC_FAILED'];
/** OPT-IN (automation.pruneDeadClipsDays > 0, or dryRun report). Rendered files of clips that were NEVER uploaded (no remote_id) and whose uploads all ended dead (cancelled / failed / QC-failed)
 *  and are older than N days. Same safety as cleanupPublishedClips: only inside the clip folders, local-source (manual) clips and anything with a remote id or a live upload are kept; DB rows stay. */
export function pruneDeadClips(store: Store, cfg: Config, o: { dryRun?: boolean; days?: number; now?: number } = {}): { deleted: number; freedMB: number; clips: number } {
  const days = o.days ?? cfg.automation.pruneDeadClipsDays ?? 0; if (!(days > 0)) return { deleted: 0, freedMB: 0, clips: 0 };
  const roots = [cfg.dirs.rawClips, cfg.dirs.editedShorts].map((d) => resolve(d) + sep); const now = o.now ?? Date.now(); let deleted = 0, freed = 0, clips = 0;
  const rows = store.all<{ id: number; raw_path: string | null; edited_path: string | null }>(`SELECT id, raw_path, edited_path FROM clips WHERE (COALESCE(edited_path,'')<>'' OR COALESCE(raw_path,'')<>'') AND NOT EXISTS (SELECT 1 FROM candidates k JOIN videos v ON v.id=k.video_id JOIN sources s ON s.id=v.source_id WHERE k.id=clips.candidate_id AND s.kind='local')`);
  for (const c of rows) {
    const ups = store.all<{ state: string; t: string; remote_id: string | null }>('SELECT state, updated_at t, remote_id FROM uploads WHERE clip_id=?', c.id);
    if (!ups.length || ups.some((u) => !DEAD.includes(u.state) || u.remote_id)) continue;
    if (ups.some((u) => now - Date.parse(u.t.replace(' ', 'T') + 'Z') < days * 86400_000)) continue;
    let any = false;
    for (const f of [c.edited_path, c.raw_path]) {
      if (!f) continue; const p = resolve(f); if (!roots.some((r) => p.startsWith(r)) || !existsSync(p)) continue;
      try { const sz = statSync(p).size; if (!o.dryRun) rmSync(p, { force: true }); deleted++; freed += sz / 1048576; any = true; } catch { /* keep going */ }
    }
    if (any) clips++;
  }
  return { deleted, freedMB: Math.round(freed), clips };
}
