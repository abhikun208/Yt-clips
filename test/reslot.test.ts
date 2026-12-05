import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { reslotFarFuture } from '../src/publish/reslot.ts';
import { tmpDir } from './helpers.ts';

function world() {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { platforms: ['youtube_shorts'] }, schedule: { perDayCap: 7 } } as never });
  const s = new Store(':memory:');
  s.exec(`INSERT INTO sources(id, kind, uri, channel_id) VALUES (1,'local','u',1)`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/v','f')`);
  return { cfg, s };
}
test('reslot: far-future (23 days) jobs move to near days, only earlier, per-day cap respected, nothing deleted; dry-run changes nothing', () => {
  const { cfg, s } = world(); const now = new Date('2026-12-04T16:00:00Z');
  for (let i = 1; i <= 20; i++) { s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,1,0,10,.9,?)`, i, `c${i}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass) VALUES (?,?,?,1)`, i, i, `o${i}`);
    s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, scheduled_at) VALUES (?,?,?,?,1,?)`, i, 'youtube_shorts', i % 2 ? 'SCHEDULED_OR_APPROVED' : 'UNLISTED_VERIFIED', `k${i}`, new Date(Date.UTC(2026, 11, 27, 5 + i % 6, 0)).toISOString()); }
  s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, scheduled_at) VALUES (1,'youtube_shorts','PUBLISHED','onplat',1,'2026-12-28T05:00:00.000Z')`);
  const before = s.all<{ scheduled_at: string }>('SELECT scheduled_at FROM uploads ORDER BY id');
  const dry = reslotFarFuture(s, cfg, { now }); assert.equal(dry.applied, false); assert.equal(dry.moves.length, 20); assert.equal(dry.onPlatformFuture, 1); assert.equal(dry.farFutureByState.PUBLISHED, 1); assert.equal(dry.farFutureByState.SCHEDULED_OR_APPROVED, 10); assert.match(dry.note, /already scheduled ON the platform/);
  assert.deepEqual(s.all('SELECT scheduled_at FROM uploads ORDER BY id'), before, 'dry-run changed nothing');
  const r = reslotFarFuture(s, cfg, { now, apply: true }); assert.equal(r.moves.length, 20);
  const after = s.all<{ scheduled_at: string }>(`SELECT scheduled_at FROM uploads WHERE state<>'PUBLISHED'`).map((x) => x.scheduled_at);
  assert.equal(after.length, 20, 'nothing deleted'); assert.ok(after.every((a) => a < '2026-12-27'), 'all moved earlier: ' + after.slice(-1));
  assert.ok(Math.max(...after.map((a) => Date.parse(a))) < now.getTime() + 15 * 86_400_000, '20 jobs land within 15 days (planner posts only at the preferred hours, so slots/day < cap): ' + JSON.stringify(after.sort()));
  const perDay = new Map<string, number>(); for (const a of after) { const d = new Date(Date.parse(a) + 5.5 * 3600_000).toISOString().slice(0, 10); perDay.set(d, (perDay.get(d) ?? 0) + 1); } assert.ok([...perDay.values()].every((n) => n <= 7), JSON.stringify([...perDay]));
  assert.equal(s.get<{ scheduled_at: string }>(`SELECT scheduled_at FROM uploads WHERE idempotency_key='onplat'`)!.scheduled_at, '2026-12-28T05:00:00.000Z', 'platform-side jobs untouched');
});

test('perDayCap 6 with only 3 baseline hours => 6 posting hours (cap is real throughput), spread, none in quiet hours', async () => {
  const { fillHours } = await import('../src/schedule/scheduler.ts');
  const h = fillHours([12, 18, 21], { perDayCap: 6, minGapMinutes: 180, quietHours: [0, 6], baselineHours: [12, 18, 21], jitterMinutes: 25 });
  assert.equal(h.length, 6, JSON.stringify(h)); assert.ok(h.every((x) => x >= 6)); const g = h.map((x, i) => (i ? x - h[i - 1]! : 99)).slice(1); assert.ok(g.every((d) => d >= 3), JSON.stringify(h));
  assert.deepEqual(fillHours([12, 18, 21], { perDayCap: 3, minGapMinutes: 180, quietHours: [0, 6], baselineHours: [12, 18, 21], jitterMinutes: 25 }), [12, 18, 21], 'cap 3 unchanged');
});
