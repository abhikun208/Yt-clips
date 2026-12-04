import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick, channelQuota } from '../src/publish/service.ts';
import { tmpDir } from './helpers.ts';
import { getChannel } from '../src/channels.ts';

function world(platforms: string[]) {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms, blockGenericMetadata: false, maxAdvancePerCycle: 3, fairMaxQueued: 2 }, schedule: { perDayCap: 7 } } as never });
  const s = new Store(':memory:'); let clip = 0;
  for (const src of [34, 2, 32, 64]) {
    s.exec(`INSERT INTO sources(id, kind, uri, channel_id) VALUES (?,?,?,1)`, src, 'local', `u${src}`); /* explicitly assigned to Main: unassigned sources are blocked (no_route) */ s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (?,?,?,?)`, src, src, `/v${src}`, `f${src}`);
    for (let i = 0; i < 5; i++) { clip++; s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,?,0,10,.9,?)`, clip, src, `c${clip}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass, review, edited_path, metadata_json) VALUES (?,?,?,1,'pending','/nope.mp4',?)`, clip, clip, `o${clip}`, JSON.stringify({ title: `Real title ${clip} from the clip`, description: 'd', tags: ['a'] })); }
  }
  return { cfg, s };
}
const count = (s: Store, platform: string) => s.get<{ n: number }>(`SELECT COUNT(*) n FROM uploads WHERE platform=?`, platform)!.n;

test('BUG A: 4 sources x cap 2 under a channel daily cap of 7 => exactly 7 are allocated (never 8/9); rotation pointer persists when quota frees', async () => {
  const { cfg, s } = world(['youtube_shorts']);
  for (let i = 0; i < 8; i++) await automationTick(s, cfg);
  assert.equal(count(s, 'youtube_shorts'), 7, 'allocated == channel daily cap');
  const per = s.all<{ sid: number; n: number }>(`SELECT v.source_id sid, COUNT(*) n FROM uploads u JOIN clips c ON c.id=u.clip_id JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id GROUP BY v.source_id`);
  assert.ok(per.every((r) => r.n <= 2), JSON.stringify(per)); assert.equal(per.length, 4, 'every source got a share');
  const last = JSON.parse(s.get<{ v: string }>(`SELECT v FROM kv WHERE k LIKE 'fair:%youtube_shorts%' AND k NOT LIKE 'fair:youtube_shorts:%'`)?.v ?? '{}').last as number;
  s.exec(`UPDATE uploads SET state='PUBLISHED', updated_at=datetime('now','-2 days')`); // a day later: quota is free again
  await automationTick(s, cfg);
  const fresh = s.all<{ sid: number }>(`SELECT v.source_id sid FROM uploads u JOIN clips c ON c.id=u.clip_id JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE u.state<>'PUBLISHED' ORDER BY u.id`);
  assert.ok(fresh.length > 0 && fresh[0]!.sid !== last, `rotation continues after source ${last}, not from the same one again (${fresh[0]?.sid})`);
});

test('BUG B: a full platform (instagram) never blocks another platform (youtube) - independent quota ledger and rotation per platform', async () => {
  const { cfg, s } = world(['instagram_reels', 'youtube_shorts']);
  for (let i = 1; i <= 7; i++) { s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, created_at) VALUES (?,?,?,?,1,datetime('now'))`, i, 'instagram_reels', 'QC_PASSED', `ig${i}`); }
  for (let i = 0; i < 3; i++) await automationTick(s, cfg);
  assert.equal(count(s, 'instagram_reels'), 7, 'instagram stays at its cap (nothing new)'); assert.ok(count(s, 'youtube_shorts') > 0, 'youtube still picked'); assert.ok(count(s, 'youtube_shorts') <= 7);
});

test('REGRESSION (phone log used:85 vs cap 7): backlog spread over the next 10 days is NOT counted - used is TODAY only, picker still picks', async () => {
  const { cfg, s } = world(['youtube_shorts']);
  const ch = getChannel(s, 1);
  const states = ['UNLISTED_VERIFIED', 'SCHEDULED_OR_APPROVED', 'QC_PASSED', 'UPLOAD_PENDING'];
  for (let i = 1; i <= 8; i++) { // 85 in the owner's DB; every row is tomorrow or later
    s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, scheduled_at) VALUES (?,?,?,?,1,datetime('now','+' || ? || ' hours'))`, i, 'youtube_shorts', states[i % 4] ?? 'QC_PASSED', `fut${i}`, 30 + i * 11);
  }
  for (let i = 9; i <= 12; i++) s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, updated_at) VALUES (?,?,?,?,1,datetime('now','-5 days'))`, i, 'youtube_shorts', 'QC_PASSED', `old${i}`); // stale unscheduled backlog
  const q = channelQuota(s, cfg, ch, 'youtube_shorts');
  assert.ok(q.used <= 7, `used=${q.used} must be today's count, not the 12-row backlog`); assert.equal(q.used, 0); assert.equal(q.remaining, 7);
  const before = count(s, 'youtube_shorts'); await automationTick(s, cfg);
  assert.ok(count(s, 'youtube_shorts') > before, 'picker queued a new clip because today used < cap');
});

test('today-window: in-flight + published today + due today count; tomorrow does not', () => {
  const { cfg, s } = world(['youtube_shorts']); const ch = getChannel(s, 1);
  const add = (i: number, st: string, sched: string | null, upd: string) => s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, scheduled_at, updated_at) VALUES (?,?,?,?,1,?,?)`, i, 'youtube_shorts', st, `w${i}`, sched, upd);
  add(1, 'UPLOADING', null, "2000-01-01 00:00:00"); // in-flight always counts
  add(2, 'PUBLISHED', null, new Date().toISOString().slice(0, 19).replace('T', ' ')); // published just now
  add(3, 'PUBLISHED', null, '2000-01-01 00:00:00'); // published long ago
  add(4, 'SCHEDULED_OR_APPROVED', new Date(Date.now() + 36 * 3600_000).toISOString(), "2000-01-01 00:00:00"); // 36h ahead = never today
  assert.equal(channelQuota(s, cfg, ch, 'youtube_shorts').used, 2);
});

test('85-row mixed fixture (owner dataset): used = 7 exactly; old backlog TOUCHED today, future jobs and other accounts excluded; IST midnight boundary', () => {
  const { cfg, s } = world(['youtube_shorts']); const ch = getChannel(s, 1);
  s.exec(`INSERT INTO channels(id, slug, name) VALUES (2,'yashh','Yashh Comedy')`);
  const now = new Date('2026-12-04T10:00:00Z'); // 15:30 IST; IST day = [2026-12-03T18:30Z, 2026-12-04T18:30Z)
  const ts = (iso: string) => iso.slice(0, 19).replace('T', ' ');
  let n = 0; const add = (state: string, o: { sched?: string | null; created?: string | null; upd?: string; ch?: number; remote?: string }) => { n++; s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, scheduled_at, created_at, updated_at, remote_id) VALUES (?,?,?,?,?,?,?,?,?)`, ((n - 1) % 20) + 1, 'youtube_shorts', state, `mix${n}`, o.ch ?? 1, o.sched ?? null, o.created ?? null, o.upd ?? ts(now.toISOString()), o.remote ?? null); };
  for (let i = 0; i < 3; i++) { add('PUBLISHED', { upd: '2026-12-04 06:00:00', created: '2026-12-01 00:00:00', remote: `p${i}` }); } // published today
  for (let i = 0; i < 2; i++) add('SCHEDULED_OR_APPROVED', { sched: '2026-12-04T14:00:00.000Z' }); // scheduled today
  add('UNLISTED_VERIFIED', { sched: '2026-12-04T18:29:00.000Z' }); // 23:59 IST = still today
  add('UPLOAD_PENDING', { sched: '2026-12-04T09:00:00.000Z', created: '2026-12-04 02:00:00' }); // queued today with schedule
  for (let i = 0; i < 50; i++) add('QC_PASSED', { created: '2026-11-20 00:00:00', upd: ts(now.toISOString()) }); // OLD backlog, updated_at touched today
  for (let i = 0; i < 20; i++) add('SCHEDULED_OR_APPROVED', { sched: new Date(now.getTime() + (9 + i * 12) * 3600_000).toISOString() }); // future (first = 00:30 IST tomorrow)
  add('SCHEDULED_OR_APPROVED', { sched: '2026-12-04T18:31:00.000Z' }); // 00:01 IST tomorrow = NOT today
  for (let i = 0; i < 8; i++) add('SCHEDULED_OR_APPROVED', { sched: '2026-12-04T14:00:00.000Z', ch: 2 }); // other account
  (cfg as { timezone: string }).timezone = 'Asia/Kolkata';
  const q = channelQuota(s, cfg, ch, 'youtube_shorts', now);
  assert.equal(q.used, 7, JSON.stringify(q)); assert.equal(q.remaining, 0);
  assert.equal(channelQuota(s, cfg, getChannel(s, 2), 'youtube_shorts', now).used, 8, 'other account counted separately');
});
