import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { queueUpload } from '../src/publish/machine.ts';
import { planFromStore, reserveSlot } from '../src/schedule/analytics.ts';
import { tmpDir } from './helpers.ts';

const sched = { perDayCap: 3, minGapMinutes: 60, quietHours: [0, 6] as [number, number], baselineHours: [9, 13, 19], jitterMinutes: 0, timezone: 'Asia/Kolkata' };
function seed(path: string) {
  const s = new Store(path); s.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`);
  for (const i of [1, 2, 3]) { s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,1,0,10,.5,?)`, i, `c${i}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass) VALUES (?,?,?,1)`, i, i, `o${i}`); }
  return s;
}

test('parallel queueUpload for the same clip+platform => exactly one job (also when another process inserts between SELECT and INSERT)', async () => {
  const p = join(tmpDir(), 'a.db'); const a = seed(p); const b = new Store(p);
  const ids = await Promise.all([1, 2, 3, 4].map(async () => queueUpload(a, 1, 'youtube_shorts')));
  assert.equal(new Set(ids).size, 1); assert.equal(a.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n, 1);
  // race: a competing process wins the INSERT right after our SELECT found nothing
  const realGet = a.get.bind(a); let raced = false;
  (a as unknown as { get: typeof a.get }).get = ((sql: string, ...args: never[]) => { const r = (realGet as (q: string, ...x: never[]) => unknown)(sql, ...args); if (!raced && /idempotency_key=\?/.test(sql)) { raced = true; b.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id) VALUES (2,'youtube_shorts','QC_PASSED','youtube_shorts:o2',1)`); } return r; }) as typeof a.get;
  const id = queueUpload(a, 2, 'youtube_shorts'); (a as unknown as { get: typeof a.get }).get = realGet as typeof a.get;
  assert.equal(a.get<{ n: number }>(`SELECT COUNT(*) n FROM uploads WHERE idempotency_key='youtube_shorts:o2'`)!.n, 1); assert.ok(id > 0);
});

test('two overlapping ticks never get the same slot: reserveSlot plans+writes atomically; the old plan-then-await pattern double-booked', () => {
  const s = seed(join(tmpDir(), 'b.db')); const ids = [1, 2, 3].map((c) => queueUpload(s, c, 'youtube_shorts'));
  s.exec(`UPDATE uploads SET state='UNLISTED_VERIFIED'`);
  const o = { tz: 'Asia/Kolkata', cfg: sched, from: new Date('2026-12-03T03:00:00Z'), platform: 'youtube_shorts', channelId: 1, asap: false };
  // old behaviour (plan only, write later after an await): both ticks see an empty calendar => same slot
  const x = planFromStore(s, { ...o, n: 1 }).slots[0]!.at.getTime(), y = planFromStore(s, { ...o, n: 1 }).slots[0]!.at.getTime(); assert.equal(x, y, 'demonstrates the race');
  const a = reserveSlot(s, ids[0]!, o)!, b = reserveSlot(s, ids[1]!, o)!, c = reserveSlot(s, ids[2]!, o)!;
  assert.equal(new Set([a.getTime(), b.getTime(), c.getTime()]).size, 3, 'three distinct slots');
  assert.ok(Math.abs(b.getTime() - a.getTime()) >= 60 * 60_000 && Math.abs(c.getTime() - b.getTime()) >= 60 * 60_000, 'min gap kept between reservations');
});
