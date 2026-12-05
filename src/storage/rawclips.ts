import { existsSync, statSync, unlinkSync } from 'node:fs';
import type { Store } from '../db.ts';

/**
 * raw_clips cleanup (the unedited frame-accurate cut that render.ts keeps next to the edited short = every clip stored twice).
 * Deletes ONLY the raw file of a clip when ALL hold: QC passed, the edited short exists on disk, the source video file still exists (so a re-render can re-cut the raw),
 * and no upload of that clip is in flight. Never touches edited_shorts, source_videos, DB rows, tokens. DRY-RUN by default: nothing is deleted without apply:true.
 */
export interface RawCandidate { clipId: number; path: string; bytes: number }
export function cleanupRawClips(store: Store, o: { apply?: boolean; limit?: number } = {}): { applied: boolean; candidates: number; bytes: number; deleted: number; freedBytes: number; skipped: Record<string, number>; sample: RawCandidate[] } {
  const skipped: Record<string, number> = { noRawFile: 0, editedMissing: 0, sourceMissing: 0, inFlight: 0, qcNotPassed: 0 };
  const cands: RawCandidate[] = [];
  for (const c of store.all<{ id: number; raw_path: string | null; edited_path: string | null; qc_pass: number | null; vpath: string | null }>(`SELECT c.id, c.raw_path, c.edited_path, c.qc_pass, v.path vpath FROM clips c JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE c.raw_path IS NOT NULL ORDER BY c.id`)) {
    if (!c.qc_pass) { skipped.qcNotPassed!++; continue; }
    if (!c.raw_path || !existsSync(c.raw_path)) { skipped.noRawFile!++; continue; }
    if (!c.edited_path || !existsSync(c.edited_path)) { skipped.editedMissing!++; continue; }
    if (!c.vpath || !existsSync(c.vpath)) { skipped.sourceMissing!++; continue; }
    if (store.get(`SELECT 1 FROM uploads WHERE clip_id=? AND state IN ('UPLOADING','UPLOAD_VERIFYING','UPLOAD_PENDING')`, c.id)) { skipped.inFlight!++; continue; }
    cands.push({ clipId: c.id, path: c.raw_path, bytes: statSync(c.raw_path).size });
  }
  const bytes = cands.reduce((a, b) => a + b.bytes, 0); let deleted = 0, freed = 0;
  if (o.apply) for (const c of cands.slice(0, o.limit ?? cands.length)) { try { unlinkSync(c.path); deleted++; freed += c.bytes; store.logState('clip', c.clipId, null, 'RAW_REMOVED', c.path); } catch { /* leave it, report via counts */ } }
  return { applied: !!o.apply, candidates: cands.length, bytes, deleted, freedBytes: freed, skipped, sample: cands.slice(0, 5) };
}
