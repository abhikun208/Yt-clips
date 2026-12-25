import { existsSync } from 'node:fs';
import { momentSig, sameFootage } from './visualdup.ts';
/** Clip Review Gallery: what the AI picked (with VPS) and what it rejected (with the reason); the owner can promote / demote.
 *  Overrides are logged (kv ring `ovr:log`) and counted per category (kv `ovr:cat`); learnedCategoryPrior applies a small bounded nudge (0.9..1.1). No schema change beyond v29. */
import type { Store } from '../db.ts';
import { enqueue } from '../db.ts';

export interface SelectedRow { candidateId: number; videoId: number; start: number; end: number; score: number; vps: number | null; category: string | null; reason: string | null; hook: string | null; status: string; tag: string | null; clipId: number | null; fallback: boolean }
export interface RejectedRow { rejectId: number; videoId: number; start: number; end: number; score: number; vps: number | null; category: string | null; hook: string | null; reason: string; decision: string | null; canRender?: boolean }

const kvGet = (s: Store, k: string): string | undefined => s.get<{ v: string }>('SELECT v FROM kv WHERE k=?', k)?.v;
const kvSet = (s: Store, k: string, v: string): void => { s.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v, updated_at=datetime('now')`, k, v); };
const tagOf = (reason: string | null): string | null => (reason && /^User Approved/.test(reason) ? 'User Approved' : reason && /^User Rejected/.test(reason) ? 'User Rejected' : reason && /^Fallback Generated/.test(reason) ? 'Fallback Generated' : null);

/** false when the video file is a live chunk the rolling buffer already deleted: such a moment can never be rendered, so the UI must not offer "Promote". */
function sourceStillThere(store: Store, videoId: number): boolean {
  const vp = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', videoId)?.path; if (!vp) return true;
  return !(store.get('SELECT 1 FROM kv WHERE k=?', `live:video:${videoId}`) && !existsSync(vp));
}
export function decisions(store: Store, o: { videoId?: number; limit?: number } = {}): { selected: SelectedRow[]; rejected: RejectedRow[] } {
  const lim = Math.max(1, Math.min(o.limit ?? 60, 200)); const vid = o.videoId ?? null;
  const selected = store.all<{ id: number; video_id: number; start_sec: number; end_sec: number; score: number; vps: number | null; category: string | null; reason: string | null; hook: string | null; status: string; clip_id: number | null }>(
    `SELECT c.id, c.video_id, c.start_sec, c.end_sec, c.score, o.score vps, c.category, c.reason, c.hook, c.status, (SELECT id FROM clips k WHERE k.candidate_id=c.id ORDER BY k.id DESC LIMIT 1) clip_id FROM candidates c LEFT JOIN candidate_opportunity o ON o.candidate_id=c.id WHERE c.status IN ('candidate','rendered','rejected') AND (? IS NULL OR c.video_id=?) ORDER BY c.id DESC LIMIT ?`, vid, vid, lim)
    .map((r) => ({ candidateId: r.id, videoId: r.video_id, start: r.start_sec, end: r.end_sec, score: r.score, vps: r.vps !== null ? Math.round(r.vps) : Math.round(r.score * 100), category: r.category, reason: r.reason, hook: r.hook, status: r.status, tag: tagOf(r.reason), clipId: r.clip_id, fallback: /^fallback_/.test(r.category ?? '') }));
  const rejected = store.all<{ id: number; video_id: number; start_sec: number; end_sec: number; score: number; vps: number | null; category: string | null; hook: string | null; reason: string; decision: string | null }>(
    `SELECT id, video_id, start_sec, end_sec, score, vps, category, hook, reason, decision FROM candidate_rejects WHERE (? IS NULL OR video_id=?) ORDER BY id DESC LIMIT ?`, vid, vid, lim)
    .map((r) => ({ rejectId: r.id, videoId: r.video_id, start: r.start_sec, end: r.end_sec, score: r.score, vps: r.vps !== null ? Math.round(r.vps) : null, category: r.category, hook: r.hook, reason: r.reason, decision: r.decision, canRender: sourceStillThere(store, r.video_id) }));
  return { selected, rejected };
}

function learn(store: Store, action: 'promote' | 'demote', category: string | null, ref: Record<string, unknown>): void {
  try {
    const cat = category || 'unknown'; const m = JSON.parse(kvGet(store, 'ovr:cat') ?? '{}') as Record<string, { up: number; down: number }>; const e = (m[cat] ??= { up: 0, down: 0 }); if (action === 'promote') e.up++; else e.down++; kvSet(store, 'ovr:cat', JSON.stringify(m));
    const l = JSON.parse(kvGet(store, 'ovr:log') ?? '[]') as unknown[]; l.push({ at: new Date().toISOString(), action, category: cat, ...ref }); kvSet(store, 'ovr:log', JSON.stringify(l.slice(-500)));
  } catch { /* learning is best-effort */ }
}
/** bounded nudge from owner overrides: +2% per net promote, -2% per net demote, clamped to 0.9..1.1 */
export function overrideFactors(store: Store): Record<string, number> {
  try { const m = JSON.parse(kvGet(store, 'ovr:cat') ?? '{}') as Record<string, { up: number; down: number }>; const out: Record<string, number> = {}; for (const [k, v] of Object.entries(m)) { const f = Math.max(0.9, Math.min(1.1, 1 + 0.02 * (v.up - v.down))); if (f !== 1) out[k] = +f.toFixed(3); } return out; } catch { return {}; }
}

export type OverrideResult = { ok: true; action: string; candidateId: number; tag: string; clipId?: number | null } | { ok: false; error: string };

export function override(store: Store, b: { action: string; rejectId?: number; candidateId?: number }): OverrideResult {
  if (b.action === 'promote') {
    const r = store.get<{ id: number; video_id: number; start_sec: number; end_sec: number; score: number; vps: number | null; category: string | null; reason: string; hook: string | null; transcript: string | null; language: string | null; signals_json: string | null; fingerprint: string; decision: string | null }>('SELECT * FROM candidate_rejects WHERE id=?', b.rejectId ?? -1);
    if (!r) return { ok: false, error: 'unknown rejected moment' }; if (r.decision === 'promoted') return { ok: false, error: 'already promoted' };
    { const lv = store.get(`SELECT 1 FROM kv WHERE k=?`, `live:video:${r.video_id}`); const vp = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', r.video_id)?.path; // a live chunk the rolling buffer already removed cannot be rendered any more: say so now instead of queueing a render that can only fail
      if (lv && vp && !existsSync(vp)) return { ok: false, error: `Is moment ki live chunk (video ${r.video_id}) retention se hat chuki hai - ab render nahi ho sakta. Agli baar live aate hi chunk capture hoga.` }; }
    { // duplicate protection by source timestamps: a moment that mostly overlaps a highlight already kept for this video would only make a near-identical second clip
      const dup = store.all<{ id: number; start_sec: number; end_sec: number }>(`SELECT id, start_sec, end_sec FROM candidates WHERE video_id=? AND status NOT IN ('rejected') AND fingerprint<>(SELECT fingerprint FROM candidate_rejects WHERE id=?)`, r.video_id, r.id).find((c) => { const ov = Math.min(c.end_sec, r.end_sec) - Math.max(c.start_sec, r.start_sec); return ov > 0 && ov / Math.min(c.end_sec - c.start_sec, r.end_sec - r.start_sec) > 0.5; });
      if (dup) return { ok: false, error: `Ye moment pehle se chuni hui highlight #${dup.id} (${Math.round(dup.start_sec)}s-${Math.round(dup.end_sec)}s) se overlap karta hai - duplicate clip nahi banayenge.` }; }
    { // visual duplicate: the same footage under a different timestamp/source (re-upload, mirrored stream) - three-frame difference hash, strict, cached in kv
      const vsig = (vid: number, a: number, b: number): string[] | null => { const key = `vsig:${vid}:${a.toFixed(1)}:${b.toFixed(1)}`; const hit = kvGet(store, key); if (hit) { try { return JSON.parse(hit) as string[]; } catch { /* recompute */ } }
        const path = store.get<{ path: string }>('SELECT path FROM videos WHERE id=?', vid)?.path; const sg = path ? momentSig(path, a, b) : null; if (sg) store.exec(`INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, key, JSON.stringify(sg)); return sg; };
      const mine = vsig(r.video_id, r.start_sec, r.end_sec);
      if (mine) { const others = store.all<{ id: number; video_id: number; start_sec: number; end_sec: number }>(`SELECT id, video_id, start_sec, end_sec FROM candidates WHERE status NOT IN ('rejected') AND fingerprint<>(SELECT fingerprint FROM candidate_rejects WHERE id=?) ORDER BY id DESC LIMIT 12`, r.id);
        const twin = others.find((o) => { const sg = vsig(o.video_id, o.start_sec, o.end_sec); return !!sg && sameFootage(mine, sg); });
        if (twin) return { ok: false, error: `Ye moment dikhne mein highlight #${twin.id} jaisa hi hai (same footage, alag timestamp) - duplicate clip nahi banayenge.` }; } }
    const sig = { ...(JSON.parse(r.signals_json ?? '{}') as Record<string, number>), user_approved: 1 }; let cid = 0;
    store.tx(() => {
      store.exec(`INSERT INTO candidates(video_id, start_sec, end_sec, score, category, reason, hook, transcript, language, confidence, signals_json, fingerprint, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'candidate')
        ON CONFLICT(fingerprint) DO UPDATE SET status='candidate', reason=excluded.reason, signals_json=excluded.signals_json`, r.video_id, r.start_sec, r.end_sec, r.score, r.category, `User Approved: ${r.reason}`, r.hook, r.transcript, r.language, 0.5, JSON.stringify(sig), r.fingerprint);
      cid = store.get<{ id: number }>('SELECT id FROM candidates WHERE fingerprint=?', r.fingerprint)!.id;
      if (r.vps !== null) store.exec(`INSERT INTO candidate_opportunity(candidate_id, score, parts_json) VALUES (?,?,?) ON CONFLICT(candidate_id) DO NOTHING`, cid, r.vps, JSON.stringify({ parts: {}, unavailable: [], reasons: ['user approved'] }));
      store.exec(`UPDATE candidate_rejects SET decision='promoted' WHERE id=?`, r.id);
    });
    try { enqueue(store, 'render', `render:${cid}`); } catch { /* the pipeline tick also wakes candidate rows */ }
    learn(store, 'promote', r.category, { rejectId: r.id, candidateId: cid, why: r.reason.slice(0, 80) });
    return { ok: true, action: 'promote', candidateId: cid, tag: 'User Approved' };
  }
  if (b.action === 'demote') {
    const c = store.get<{ id: number; category: string | null; reason: string | null; status: string }>('SELECT id, category, reason, status FROM candidates WHERE id=?', b.candidateId ?? -1); if (!c) return { ok: false, error: 'unknown candidate' };
    let clipId: number | null = null;
    store.tx(() => {
      store.exec(`UPDATE candidates SET status='rejected', reason=? WHERE id=?`, `User Rejected: ${(c.reason ?? '').replace(/^User (Approved|Rejected): /, '')}`, c.id);
      store.exec(`UPDATE jobs SET state='CANCELLED', lease_until=NULL WHERE state IN ('PENDING','RETRY') AND key=?`, `render:${c.id}`);
      const k = store.get<{ id: number }>('SELECT id FROM clips WHERE candidate_id=? ORDER BY id DESC LIMIT 1', c.id);
      if (k) { clipId = k.id; store.exec(`UPDATE clips SET review='rejected', review_note='User Rejected' WHERE id=?`, k.id); store.exec(`UPDATE uploads SET state='FAILED', error='User Rejected' WHERE clip_id=? AND remote_id IS NULL AND state IN ('QC_PASSED','UPLOAD_PENDING','SCHEDULED_OR_APPROVED','READY_FOR_QC')`, k.id); }
    });
    learn(store, 'demote', c.category, { candidateId: c.id });
    return { ok: true, action: 'demote', candidateId: c.id, tag: 'User Rejected', clipId };
  }
  return { ok: false, error: 'action: promote ya demote' };
}
