import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { auditDb } from '../src/ops/dbsafety.ts';

const base = (): Store => { const s = new Store(':memory:'); s.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`); s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass) VALUES (1,1,'o1',1)`); return s; };
test('clean database: every check ok', () => { const r = auditDb(base()); assert.equal(r.ok, true); assert.ok(r.findings.every((x) => x.severity === 'ok'), JSON.stringify(r.findings.filter((x) => x.severity !== 'ok'))); });
test('audit reports duplicates, scheduled-without-time, unknown state, orphans - and changes NOTHING', () => {
  const s = base(); const ins = (k: string, state: string, at: string | null, clip = 1) => s.exec(`INSERT INTO uploads(clip_id, platform, state, scheduled_at, channel_id, idempotency_key, visibility) VALUES (?,?,?,?,NULL,?,'private')`, clip, 'youtube_shorts', state, at, k);
  ins('a', 'QC_PASSED', null); ins('b', 'QC_PASSED', null); ins('c', 'SCHEDULED_OR_APPROVED', null); ins('d', 'WEIRD', null);
  s.exec('PRAGMA foreign_keys=OFF'); s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, visibility) VALUES (999,'youtube_shorts','FAILED','orph','private')`);
  const before = JSON.stringify(s.all('SELECT * FROM uploads ORDER BY id')); const r = auditDb(s); const by = Object.fromEntries(r.findings.map((x) => [x.check, x]));
  assert.equal(r.ok, false); assert.ok(by.duplicate_active_uploads!.count >= 1); assert.equal(by.scheduled_without_time!.count, 1); assert.equal(by.unknown_upload_state!.count, 1); assert.equal(by.orphan_uploads!.count, 1); assert.ok(by.scheduled_without_time!.repair);
  assert.equal(JSON.stringify(s.all('SELECT * FROM uploads ORDER BY id')), before, 'read-only: no row touched');
});
