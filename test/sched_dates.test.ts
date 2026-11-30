import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, bindArgs } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { createChannel, scheduleFor } from '../src/channels.ts';
import { planFromStore } from '../src/schedule/analytics.ts';
import { rescheduleAfterPause, setUploadLimitPause, getPause } from '../src/publish/pause.ts';
import { fmtIST } from '../src/publish/pause.ts';
import { hourIn } from '../src/schedule/scheduler.ts';
import { tmpDir } from './helpers.ts';
import { join } from 'node:path';

test('a Date bound into SQLite is stored as ISO-8601 UTC text (never NULL); an invalid Date is a hard error', () => {
  const s = new Store(':memory:'); s.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, at TEXT)');
  const d = new Date('2026-12-02T13:30:00+05:30'); s.exec('INSERT INTO t(at) VALUES (?)', d as unknown as string);
  assert.equal(s.get<{ at: string }>('SELECT at FROM t')!.at, '2026-12-02T08:00:00.000Z');
  assert.throws(() => s.exec('INSERT INTO t(at) VALUES (?)', new Date('nope') as unknown as string), /not a valid time/);
  assert.equal(s.get<{ n: number }>('SELECT count(*) n FROM t')!.n, 1);
  assert.deepEqual(bindArgs([1, 'a', null, new Date(0)]), [1, 'a', null, '1970-01-01T00:00:00.000Z']);
});
test('UTC stored, IST shown: 19:00 IST == 13:30Z, and the IST label round-trips', () => {
  const at = new Date('2026-12-02T19:00:00+05:30'); assert.equal(at.toISOString(), '2026-12-02T13:30:00.000Z'); assert.equal(hourIn('Asia/Kolkata', at), 19);
  assert.match(fmtIST(at.getTime()), /02 Dec.*07:00 pm/i);
});
test('schedule + pause survive a restart (file DB reopened): same slots, same pause, uploads keep id/clip/state', () => {
  const dir = tmpDir(); const file = join(dir, 'r.db'); const cfg = loadConfig(process.cwd(), { dataDir: dir });
  let s = new Store(file); const ch = createChannel(s, { name: 'Alpha', config: { platforms: ['youtube_shorts'] } }, () => true);
  s.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`); s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
  const T0 = Date.now(); for (let i = 1; i <= 3; i++) { s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass) VALUES (?,1,?,1)`, i, `o${i}`); s.exec(`INSERT INTO uploads(clip_id, platform, state, scheduled_at, channel_id, idempotency_key, visibility) VALUES (?,?,?,?,?,?,'private')`, i, 'youtube_shorts', 'SCHEDULED_OR_APPROVED', new Date(T0 + i * 3600e3) as unknown as string, ch.id, `k${i}`); }
  const p = setUploadLimitPause(s, cfg, ch, 'youtube_shorts', 'uploadLimitExceeded', T0); assert.equal(rescheduleAfterPause(s, cfg, ch, 'youtube_shorts', p.until), 3);
  const before = s.all<{ id: number; clip_id: number; scheduled_at: string; state: string }>('SELECT id, clip_id, scheduled_at, state FROM uploads ORDER BY id');
  s = new Store(file); // "restart"
  const after = s.all<{ id: number; clip_id: number; scheduled_at: string; state: string }>('SELECT id, clip_id, scheduled_at, state FROM uploads ORDER BY id');
  assert.deepEqual(after, before); for (const r of after) { assert.ok(r.scheduled_at && new Date(r.scheduled_at).getTime() >= p.until, 'every slot is after the resume time'); assert.equal(r.state, 'SCHEDULED_OR_APPROVED'); }
  assert.equal(new Set(after.map((r) => r.scheduled_at)).size, 3, 'no two uploads share a slot'); assert.equal(getPause(s, ch.id, 'youtube_shorts', T0 + 1)?.until, p.until);
  const again = planFromStore(s, { n: 1, tz: 'Asia/Kolkata', cfg: scheduleFor(cfg, ch, 'youtube_shorts'), from: new Date(p.until), platform: 'youtube_shorts', channelId: ch.id }).slots[0]!;
  assert.ok(!after.some((r) => r.scheduled_at === new Date(again.at).toISOString()), 'the planner does not hand out a slot that is already taken');
});
