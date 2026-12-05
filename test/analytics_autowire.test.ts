import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick } from '../src/publish/service.ts';
import { categoryWeights } from '../src/analytics/learn.ts';
import { tmpDir } from './helpers.ts';

test('autopilot tick updates category weights by itself (no manual POST), at most every 6h', async () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: false } } as never }); const s = new Store(':memory:'); let n = 0;
  s.exec(`INSERT INTO sources(id, kind, uri, channel_id) VALUES (1,'local','u',1)`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/v','f')`);
  const seed = (cat: string, views: number, count: number) => { for (let i = 0; i < count; i++) { n++; s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, category, fingerprint) VALUES (?,1,0,30,1,?,?)`, n, cat, 'f' + n); s.exec(`INSERT INTO clips(id, candidate_id, output_id) VALUES (?,?,?)`, n, n, 'o' + n); s.exec(`INSERT INTO uploads(id, clip_id, platform, channel_id, state, remote_id, idempotency_key) VALUES (?,?,?,?,?,?,?)`, n, n, 'youtube_shorts', 1, 'PUBLISHED', 'r' + n, 'k' + n); s.exec(`INSERT INTO analytics_snapshots(platform, remote_id, views, published_at) VALUES ('youtube_shorts',?,?,'2020-01-01T00:00:00Z')`, 'r' + n, views); } };
  seed('hot', 1000, 10); seed('cold', 100, 10); seed('mid', 300, 10); // 10 judged clips per category
  assert.deepEqual(categoryWeights(s, 1), {});
  await automationTick(s, cfg); assert.deepEqual(categoryWeights(s, 1), { hot: 1.1, cold: 0.9 });
  await automationTick(s, cfg); assert.deepEqual(categoryWeights(s, 1), { hot: 1.1, cold: 0.9 }, 'not re-applied inside the 6h window');
  await automationTick(s, cfg, new Date(Date.now() + 7 * 3_600_000)); assert.equal(categoryWeights(s, 1).hot, 1.2, 'next 6h window applies the next step');
});

test('overlapping ticks apply only ONE weight step (atomic 6h guard)', async () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: false } } as never }); const s = new Store(':memory:'); let n = 0;
  s.exec(`INSERT INTO sources(id, kind, uri, channel_id) VALUES (1,'local','u',1)`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/v','f')`);
  for (const [cat, views] of [['hot', 1000], ['cold', 100], ['mid', 300]] as const) for (let i = 0; i < 10; i++) { n++; s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, category, fingerprint) VALUES (?,1,0,30,1,?,?)`, n, cat, 'f' + n); s.exec(`INSERT INTO clips(id, candidate_id, output_id) VALUES (?,?,?)`, n, n, 'o' + n); s.exec(`INSERT INTO uploads(id, clip_id, platform, channel_id, state, remote_id, idempotency_key) VALUES (?,?,?,?,?,?,?)`, n, n, 'youtube_shorts', 1, 'PUBLISHED', 'r' + n, 'k' + n); s.exec(`INSERT INTO analytics_snapshots(platform, remote_id, views, published_at) VALUES ('youtube_shorts',?,?,'2020-01-01T00:00:00Z')`, 'r' + n, views); }
  const at = new Date(); await Promise.all([automationTick(s, cfg, at), automationTick(s, cfg, at), automationTick(s, cfg, at)]);
  assert.deepEqual(categoryWeights(s, 1), { hot: 1.1, cold: 0.9 }, 'three simultaneous ticks => one step, not three');
});
