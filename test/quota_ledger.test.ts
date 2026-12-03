import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick } from '../src/publish/service.ts';
import { tmpDir } from './helpers.ts';

function world(platforms: string[]) {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms, blockGenericMetadata: false, maxAdvancePerCycle: 3, fairMaxQueued: 2 }, schedule: { perDayCap: 7 } } as never });
  const s = new Store(':memory:'); let clip = 0;
  for (const src of [34, 2, 32, 64]) {
    s.exec(`INSERT INTO sources(id, kind, uri) VALUES (?,?,?)`, src, 'local', `u${src}`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (?,?,?,?)`, src, src, `/v${src}`, `f${src}`);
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
  for (let i = 1; i <= 7; i++) { s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id) VALUES (?,?,?,?,1)`, i, 'instagram_reels', 'QC_PASSED', `ig${i}`); }
  for (let i = 0; i < 3; i++) await automationTick(s, cfg);
  assert.equal(count(s, 'instagram_reels'), 7, 'instagram stays at its cap (nothing new)'); assert.ok(count(s, 'youtube_shorts') > 0, 'youtube still picked'); assert.ok(count(s, 'youtube_shorts') <= 7);
});
