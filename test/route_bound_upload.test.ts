import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick, routeDiagnostics } from '../src/publish/service.ts';
import { addRoute, listRoutes, disableRoutesForAccount, migrateLegacyRoutes, routeVerdict } from '../src/accounts/routes.ts';
import { sourceAllows, setSourcePolicy, NEW_SOURCE_POLICY } from '../src/accounts/sourcepolicy.ts';
import { tmpDir } from './helpers.ts';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

function world() {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms: ['youtube_shorts', 'instagram_reels', 'facebook_reels'], blockGenericMetadata: false, maxAdvancePerCycle: 9 }, schedule: { perDayCap: 7 } } as never });
  const s = new Store(':memory:');
  s.exec(`INSERT INTO channels(slug, name) VALUES ('decider','Decider Gaming')`); s.exec(`INSERT INTO channels(slug, name) VALUES ('team','Team Unknown 1M')`);
  const acct = (id: string, platform: string, name: string, slug: string) => s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref) VALUES (?,?,?,?,?,?)`, id, platform, id, name, slug, 'sec');
  acct('yt:D', 'youtube', 'Decider Gaming', 'decider'); acct('ig:D', 'instagram', 'Decider (IG)', 'decider'); acct('ig:T', 'instagram', 'Team Unknown 1M', 'team'); acct('fb:T', 'facebook', 'Team Unknown 1M', 'team');
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'local','u1')`); // NO channel assigned: only routes decide
  s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/v','f')`);
  for (let i = 1; i <= 4; i++) { s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,1,0,10,.9,?)`, i, `c${i}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass, review, edited_path, metadata_json) VALUES (?,?,?,1,'pending','/e.mp4','{"title":"T","description":"d"}')`, i, i, `o${i}`); }
  return { cfg, s };
}
const jobs = (s: Store) => s.all<{ platform: string; destination_id: string | null; channel_id: number }>(`SELECT platform, destination_id, channel_id FROM uploads ORDER BY id`);

test('phone: source OWNED by a channel + route only to its YouTube account => nothing on that channel\'s Instagram/Facebook, no destination-less job', async () => {
  const { cfg, s } = world();
  s.exec(`UPDATE sources SET channel_id=(SELECT id FROM channels WHERE slug='decider') WHERE id=1`);
  addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' });
  for (let i = 0; i < 4; i++) await automationTick(s, cfg);
  const j = jobs(s); assert.ok(j.length > 0, 'youtube goes');
  assert.deepEqual([...new Set(j.map((x) => x.platform))], ['youtube_shorts'], JSON.stringify(j));
  assert.ok(j.every((x) => x.destination_id === 'yt:D'), 'every job is bound to the ticked account: ' + JSON.stringify(j));
});

test('phone: two ticked accounts on the same platform => one job per ticked account, a third account of that platform gets nothing', async () => {
  const { cfg, s } = world();
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref) VALUES ('ig:X','instagram','ig:X','Other IG','decider','sec')`);
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:D' }); addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  for (let i = 0; i < 4; i++) await automationTick(s, cfg);
  const dests = new Set(jobs(s).map((x) => x.destination_id)); assert.deepEqual([...dests].sort(), ['ig:D', 'ig:T']);
});
