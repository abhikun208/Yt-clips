import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick, queueFullTargets, sourceQueueFull } from '../src/publish/service.ts';
import { queueUpload } from '../src/publish/machine.ts';
import { addRoute } from '../src/accounts/routes.ts';
import { tmpDir } from './helpers.ts';

function world(horizon: number) {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms: ['youtube_shorts', 'instagram_reels'], blockGenericMetadata: false, maxAdvancePerCycle: 9, queueHorizonDays: horizon }, schedule: { perDayCap: 2 } } as never });
  const s = new Store(':memory:');
  s.exec(`INSERT INTO channels(slug, name) VALUES ('decider','Decider')`); s.exec(`INSERT INTO channels(slug, name) VALUES ('team','Team')`);
  const acct = (id: string, platform: string, slug: string) => s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref) VALUES (?,?,?,?,?,?)`, id, platform, id, id, slug, 'sec');
  acct('yt:D', 'youtube', 'decider'); acct('ig:T', 'instagram', 'team');
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'local','u1')`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/v','f')`);
  for (let i = 1; i <= 6; i++) { s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,1,0,10,.9,?)`, i, `c${i}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass, review, edited_path, metadata_json) VALUES (?,?,?,1,'pending','/e.mp4','{"title":"T","description":"d"}')`, i, i, `o${i}`); }
  return { cfg, s, team: s.get<{ id: number }>(`SELECT id FROM channels WHERE slug='team'`)!.id };
}
test('horizon: a target holding cap x days unpublished uploads is FULL; a source pauses downloads only when ALL its targets are full; nothing is deleted', () => {
  const { cfg, s, team } = world(1);
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  assert.equal(sourceQueueFull(s, cfg, 1), false, 'empty queue');
  queueUpload(s, 1, 'instagram_reels', team, 'ig:T', 'route'); assert.equal(sourceQueueFull(s, cfg, 1), false, '1 of 2');
  queueUpload(s, 2, 'instagram_reels', team, 'ig:T', 'route'); assert.equal(sourceQueueFull(s, cfg, 1), true, '2 of 2 = full');
  const full = queueFullTargets(s, cfg); assert.ok(full.some((x) => x.channel === 'team' && x.platform === 'instagram_reels' && x.pending === 2 && x.limit === 2), JSON.stringify(full));
  addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' }); assert.equal(sourceQueueFull(s, cfg, 1), false, 'one target still has room -> keep downloading');
  assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n, 2, 'no job deleted');
});
test('horizon: automationTick queues nothing new for a full target; horizon 0 = off', async () => {
  const { cfg, s, team } = world(1);
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  queueUpload(s, 1, 'instagram_reels', team, 'ig:T', 'route'); queueUpload(s, 2, 'instagram_reels', team, 'ig:T', 'route');
  await automationTick(s, cfg); await automationTick(s, cfg);
  assert.equal(s.get<{ n: number }>(`SELECT COUNT(*) n FROM uploads WHERE platform='instagram_reels'`)!.n, 2, 'still 2: full target gets nothing new');
  const off = world(0); assert.equal(queueFullTargets(off.s, off.cfg).length, 0); assert.equal(sourceQueueFull(off.s, off.cfg, 1), false);
});
