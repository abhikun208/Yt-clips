import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { getChannel, updateChannel } from '../src/channels.ts';
import { automationTick, platformAllowed } from '../src/publish/service.ts';
import { tmpDir } from './helpers.ts';

function seed(platforms: string[] | undefined) {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms: ['youtube_shorts'], blockGenericMetadata: false } } }); const store = new Store(':memory:');
  const main = getChannel(store, null); const ch = platforms ? updateChannel(store, main.id, { config: { platforms } }, () => true) : main; // clips without a source belong to the main channel
  store.exec(`INSERT INTO videos(id, path, fingerprint, source_id) VALUES (1,'/x','f',NULL)`); store.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
  store.exec(`INSERT INTO clips(id, candidate_id, output_id, edited_path, qc_pass, metadata_json) VALUES (1,1,'o1','/x/c.mp4',1,?)`, JSON.stringify({ title: 'Real title from the video', description: 'd', tags: ['a'] }));
  return { cfg, store, ch };
}
test('platform ticked ON the channel is queued even when the global list is only youtube_shorts (IG/FB used to be silently skipped)', async () => {
  const { cfg, store, ch } = seed(['youtube_shorts', 'instagram_reels', 'facebook_reels']);
  assert.equal(platformAllowed(cfg, ch, 'instagram_reels'), true);
  await automationTick(store, cfg);
  const got = store.all<{ platform: string }>('SELECT platform FROM uploads ORDER BY platform').map((r) => r.platform); assert.deepEqual(got, ['facebook_reels', 'instagram_reels', 'youtube_shorts']);
  assert.equal(new Set(store.all<{ channel_id: number }>('SELECT channel_id FROM uploads').map((r) => r.channel_id)).size, 1);
});
test('a channel with NO own list still follows the global list (nothing new leaks to IG/FB)', async () => {
  const { cfg, store, ch } = seed(undefined);
  assert.equal(platformAllowed(cfg, ch, 'instagram_reels'), false); await automationTick(store, cfg);
  assert.deepEqual(store.all<{ platform: string }>('SELECT platform FROM uploads').map((r) => r.platform), ['youtube_shorts']);
});
test('queued IG/FB jobs of a channel-ticked platform are ADVANCED too (they sat untouched, no error, for 24h+ when only the global list was advanced)', async () => {
  const { cfg, store } = seed(['youtube_shorts', 'instagram_reels', 'facebook_reels']);
  await automationTick(store, cfg); await automationTick(store, cfg);
  for (const pf of ['instagram_reels', 'facebook_reels']) {
    const u = store.get<{ state: string; error: string | null }>('SELECT state, error FROM uploads WHERE platform=?', pf)!;
    assert.ok(u.error !== null || u.state !== 'QC_PASSED', `${pf} was never attempted (state ${u.state}, error ${u.error})`);
  }
});
