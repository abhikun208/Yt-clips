/** Re-render clips that are NOT published yet (newest first, max `limit`) so they pick up newer fixes (facecam-top layout, captions...). Each run makes a NEW variant; the old output is never overwritten or deleted.
 *  Published/scheduled clips are never touched. Idempotent: a clip that already has a queued/running rerender is skipped. */
import type { Store } from '../db.ts';
import { enqueue } from '../db.ts';

export function rerenderUnpublished(store: Store, o: { limit?: number; dry?: boolean } = {}): { picked: number[]; skipped: { id: number; why: string }[] } {
  const limit = Math.max(1, Math.min(50, o.limit ?? 10));
  const rows = store.all<{ id: number; edited_path: string | null }>(
    `SELECT c.id, c.edited_path FROM clips c WHERE c.state IN ('QC_PASSED','QC_FAILED','RENDERED')
       AND c.variant = (SELECT MAX(variant) FROM clips x WHERE x.candidate_id=c.candidate_id)
       AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.clip_id IN (SELECT id FROM clips y WHERE y.candidate_id=c.candidate_id) AND u.state NOT IN ('FAILED','CANCELLED','READY_FOR_QC'))
     ORDER BY c.id DESC LIMIT ?`, limit);
  const picked: number[] = [], skipped: { id: number; why: string }[] = [];
  for (const r of rows) {
    if (store.get(`SELECT 1 FROM jobs WHERE state IN ('PENDING','RETRY','RUNNING') AND key LIKE ?`, `rerender:${r.id}:%`)) { skipped.push({ id: r.id, why: 'rerender pehle se queue me hai' }); continue; }
    if (!o.dry) enqueue(store, 'rerender', `rerender:${r.id}:${Date.now()}`, {}); picked.push(r.id);
  }
  return { picked, skipped };
}
