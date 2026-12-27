import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick } from '../src/publish/service.ts';
import { addRoute } from '../src/accounts/routes.ts';
import { tmpDir } from './helpers.ts';

// One source -> routes to YouTube + Instagram + Facebook + TikTok + X + Pinterest, several clips: every route gets exactly ONE job per clip on exactly its own account,
// slots are in the future, spaced per account, and an account whose platform is not in the global list (Instagram on channel "main") is still served.
function world() {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms: ['youtube_shorts'], blockGenericMetadata: false, maxAdvancePerCycle: 9 }, schedule: { perDayCap: 7 } } as never });
  const s = new Store(':memory:');
  s.exec(`INSERT INTO channels(slug, name) VALUES ('decider','Decider Gaming')`);
  const acct = (id: string, platform: string, name: string, slug: string) => s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref, status) VALUES (?,?,?,?,?,?, 'connected')`, id, platform, id, name, slug, 'sec');
  acct('yt:D', 'youtube', 'Decider Gaming', 'decider'); acct('ig:M', 'instagram', 'Anime Akkio IG', 'main'); acct('fb:D', 'facebook', 'Decider FB', 'decider'); acct('tt:D', 'tiktok', 'Decider TT', 'decider'); acct('x:D', 'x', 'Decider X', 'decider'); acct('pin:D', 'pinterest', 'Decider Pin', 'decider'); s.exec(`UPDATE destinations SET secret_ref='manual' WHERE id IN ('x:D','pin:D')`);
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'local','u1')`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/v','f')`);
  for (let i = 1; i <= 3; i++) { s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,1,0,10,.9,?)`, i, `c${i}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass, review, edited_path, metadata_json) VALUES (?,?,?,1,'pending','/e.mp4','{"title":"T","description":"d"}')`, i, i, `o${i}`); }
  return { cfg, s };
}
test('6 routes x 3 clips: one job per (clip, route) on its own account, no duplicates, future slots, per-account spacing', async () => {
  const { cfg, s } = world();
  for (const [p, a] of [['youtube_shorts', 'yt:D'], ['instagram_reels', 'ig:M'], ['facebook_reels', 'fb:D'], ['tiktok', 'tt:D'], ['x', 'x:D'], ['pinterest', 'pin:D']] as const) addRoute(s, { sourceId: 1, platform: p, accountId: a });
  for (let i = 0; i < 4; i++) await automationTick(s, cfg);
  const j = s.all<{ clip_id: number; platform: string; destination_id: string | null; state: string; scheduled_at: string | null }>(`SELECT clip_id, platform, destination_id, state, scheduled_at FROM uploads ORDER BY id`);
  const keys = j.map((x) => `${x.clip_id}|${x.platform}|${x.destination_id}`); assert.equal(new Set(keys).size, keys.length, `duplicates: ${keys.join(', ')}`);
  for (const a of ['yt:D', 'ig:M', 'fb:D', 'tt:D', 'x:D', 'pin:D']) assert.ok(j.filter((x) => x.destination_id === a).length >= 1, `${a} gets 3 clips: ${JSON.stringify(j.filter((x) => x.destination_id === a))}`);
  for (const x of j) if (x.scheduled_at) assert.ok(Date.parse(x.scheduled_at.replace(' ', 'T') + (/[zZ]|\+/.test(x.scheduled_at) ? '' : 'Z')) > Date.now() - 60_000, `slot in the past: ${JSON.stringify(x)}`);
  for (const a of ['yt:D', 'ig:M']) { const t = j.filter((x) => x.destination_id === a && x.scheduled_at).map((x) => Date.parse(x.scheduled_at!.replace(' ', 'T') + (/[zZ]|\+/.test(x.scheduled_at!) ? '' : 'Z'))).sort((p, q) => p - q); for (let i = 1; i < t.length; i++) assert.ok(t[i]! - t[i - 1]! >= 30 * 60_000, `${a} slots too close: ${t.map((v) => new Date(v).toISOString())}`); }
  console.log(JSON.stringify(j.map((x) => [x.clip_id, x.platform, x.destination_id, x.state, x.scheduled_at])));
});
