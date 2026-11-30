import { mkdirSync, readdirSync, unlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from '../db.ts';
import { info, warn } from '../util/log.ts';

/** Database safety net: (1) a daily automatic snapshot (last 7 kept, in backups-auto/ - never mixed with manual ones), (2) a quick integrity check so silent corruption is noticed on the same day. Secrets/tokens are never copied. */
export function integrity(store: Store): { ok: boolean; detail: string } {
  try { const rows = store.all<Record<string, string>>('PRAGMA quick_check'); const first = String(Object.values(rows[0] ?? {})[0] ?? 'no answer'); return { ok: first === 'ok', detail: first }; } catch (e) { return { ok: false, detail: (e as Error).message.slice(0, 120) }; }
}
export function autoBackup(store: Store, dataDir: string, now = new Date(), keep = 7): { made: string | null; kept: number; integrity: { ok: boolean; detail: string } } {
  const day = now.toISOString().slice(0, 10); const dir = join(dataDir, 'backups-auto'); mkdirSync(dir, { recursive: true });
  const chk = integrity(store); let made: string | null = null;
  const last = store.get<{ v: string }>(`SELECT v FROM kv WHERE k='backup:auto:last'`)?.v;
  if (last !== day) {
    if (!chk.ok) { warn('db integrity check FAILED - NOT overwriting good backups with a damaged copy', { detail: chk.detail }); }
    else { const name = `auto-${day}.db`; try { store.exec(`VACUUM INTO '${join(dir, name).replace(/'/g, "''")}'`); made = name; store.exec(`INSERT INTO kv(k,v) VALUES('backup:auto:last',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, day); info('daily db backup', { name }); } catch (e) { warn('daily db backup failed', { err: (e as Error).message.slice(0, 120) }); } }
  }
  const files = readdirSync(dir).filter((f) => /^auto-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const old of files.slice(0, Math.max(0, files.length - keep))) { try { unlinkSync(join(dir, old)); } catch { /* keep going */ } }
  void statSync; return { made, kept: Math.min(files.length, keep), integrity: chk };
}

/**
 * READ-ONLY audit: reports problems, changes NOTHING (no DELETE/UPDATE/DROP). Each finding says what is wrong and what a safe manual repair looks like; any repair is the owner's decision after a backup.
 * Checks: integrity, foreign keys, duplicate active uploads per clip+account+platform, uploads/clips/candidates/videos orphans, scheduled uploads without a time, uploads with an unknown state, enabled destinations whose channel is gone, stale OAuth/pause kv rows.
 */
export interface DbFinding { check: string; severity: 'ok' | 'warn' | 'bad'; count: number; detail: string; repair?: string }
const KNOWN_STATES = ['READY_FOR_QC', 'QC_PASSED', 'UPLOAD_PENDING', 'UPLOADING', 'UPLOAD_VERIFYING', 'UNLISTED_VERIFIED', 'SCHEDULED_OR_APPROVED', 'PUBLISHED', 'FAILED', 'CANCELLED', 'MANUAL_POST', 'REJECTED', 'MANUAL_POSTED'];
export function auditDb(store: Store): { ok: boolean; findings: DbFinding[] } {
  const f: DbFinding[] = []; const n = (sql: string, ...p: (string | number)[]): number => { try { return store.get<{ n: number }>(sql, ...p)?.n ?? 0; } catch { return -1; } };
  const add = (check: string, count: number, detail: string, severity: 'warn' | 'bad', repair?: string) => f.push(count === 0 ? { check, severity: 'ok', count: 0, detail: 'ok' } : count < 0 ? { check, severity: 'warn', count: 0, detail: 'could not run (table/column missing in this schema)' } : { check, severity, count, detail, ...(repair ? { repair } : {}) });
  const ic = integrity(store); f.push({ check: 'integrity', severity: ic.ok ? 'ok' : 'bad', count: ic.ok ? 0 : 1, detail: ic.detail });
  let fk = 0; try { fk = store.all('PRAGMA foreign_key_check').length; } catch { fk = -1; } add('foreign_keys', fk, `${fk} row(s) point at a parent that does not exist`, 'bad', 'Restore from backups-auto/ or re-link the parent row; do not delete rows blindly.');
  add('duplicate_active_uploads', n(`SELECT COUNT(*) n FROM (SELECT 1 FROM uploads WHERE state NOT IN ('FAILED','CANCELLED','REJECTED') GROUP BY clip_id, COALESCE(channel_id,0), platform, COALESCE(destination_id,'') HAVING COUNT(*)>1)`), 'same clip queued more than once for the same account+platform', 'warn', 'Cancel the extra rows from the Queue tab (keep the one that is furthest along).');
  add('orphan_uploads', n(`SELECT COUNT(*) n FROM uploads u LEFT JOIN clips c ON c.id=u.clip_id WHERE c.id IS NULL`), 'uploads whose clip no longer exists', 'bad');
  add('orphan_clips', n(`SELECT COUNT(*) n FROM clips c LEFT JOIN candidates k ON k.id=c.candidate_id WHERE k.id IS NULL`), 'clips without a candidate', 'bad');
  add('orphan_candidates', n(`SELECT COUNT(*) n FROM candidates k LEFT JOIN videos v ON v.id=k.video_id WHERE v.id IS NULL`), 'candidates without a video', 'bad');
  add('scheduled_without_time', n(`SELECT COUNT(*) n FROM uploads WHERE state='SCHEDULED_OR_APPROVED' AND (scheduled_at IS NULL OR scheduled_at='')`), 'scheduled uploads with no time (they never go out)', 'bad', 'Queue tab -> "Agla free slot" for each, or let the planner re-plan them.');
  add('unknown_upload_state', n(`SELECT COUNT(*) n FROM uploads WHERE state NOT IN (${KNOWN_STATES.map(() => '?').join(',')})`, ...KNOWN_STATES), 'uploads in a state the state machine does not know', 'warn');
  add('uploads_unknown_channel', n(`SELECT COUNT(*) n FROM uploads u WHERE u.channel_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM channels c WHERE c.id=u.channel_id)`), 'uploads that point to a deleted channel', 'bad');
  add('destinations_unknown_channel', n(`SELECT COUNT(*) n FROM destinations d WHERE d.channel_slug IS NOT NULL AND NOT EXISTS (SELECT 1 FROM channels c WHERE c.slug=d.channel_slug)`), 'destinations assigned to a channel that does not exist', 'warn', 'Re-assign the destination in Accounts -> Logins.');
  add('stale_oauth_done', n(`SELECT COUNT(*) n FROM kv WHERE k LIKE 'oauth-done:%' AND updated_at < datetime('now','-1 day')`), 'old OAuth replay-cache rows (harmless, purged automatically)', 'warn');
  return { ok: f.every((x) => x.severity !== 'bad'), findings: f };
}
