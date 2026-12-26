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

test('source with 3 routes => 3 jobs, each on exactly its own account', async () => {
  const { cfg, s } = world();
  addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' }); addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' }); addRoute(s, { sourceId: 1, platform: 'facebook_reels', accountId: 'fb:T' });
  await automationTick(s, cfg);
  const j = jobs(s); const key = (x: { platform: string; destination_id: string | null }) => `${x.platform}>${x.destination_id}`;
  assert.deepEqual(j.map(key).sort(), ['facebook_reels>fb:T', 'instagram_reels>ig:T', 'youtube_shorts>yt:D'], JSON.stringify(j));
  assert.equal(addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' }).created, false, 'duplicate (source, platform, account) is refused');
  assert.equal(listRoutes(s, 1).length, 3);
});

test('source with NO instagram route => instagram BLOCKED no_route, nothing lands on Main; other platforms still go', async () => {
  const { cfg, s } = world();
  addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' });
  for (let i = 0; i < 3; i++) await automationTick(s, cfg);
  const j = jobs(s); assert.ok(j.some((x) => x.platform === 'youtube_shorts'), 'youtube routed');
  assert.ok(!j.some((x) => x.platform === 'instagram_reels' || x.platform === 'facebook_reels'), JSON.stringify(j));
  const main = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='main'")!.id; assert.ok(!j.some((x) => x.channel_id === main), 'nothing fell back to Main');
  const v = sourceAllows(s, 1, null, 'instagram_reels'); assert.equal(v.ok, false); assert.match(v.reason ?? '', /^no_route/);
  const none = world(); await automationTick(none.s, none.cfg); assert.equal(jobs(none.s).length, 0, 'a source with no route at all queues nothing');
});

test('disconnecting an account disables only ITS routes; other routes keep working; legacy mappings are copied (old table kept)', async () => {
  const { cfg, s } = world();
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:D' }); addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  assert.equal(disableRoutesForAccount(s, 'ig:D'), 1);
  const r = listRoutes(s, 1); assert.equal(r.find((x) => x.accountId === 'ig:D')!.enabled, false); assert.equal(r.find((x) => x.accountId === 'ig:T')!.enabled, true);
  s.exec(`UPDATE destinations SET status='disconnected' WHERE id='ig:D'`);
  await automationTick(s, cfg); const j = jobs(s).filter((x) => x.platform === 'instagram_reels'); assert.deepEqual(j.map((x) => x.destination_id), ['ig:T']);
  const tid = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='team'")!.id;
  s.exec(`UPDATE destinations SET status='connected' WHERE id='fb:T'`); /* the tick's registry sync marks secret-less test rows disconnected */
  s.exec(`INSERT INTO source_destinations(source_id, channel_id, platform) VALUES (1, ?, 'facebook_reels')`, tid);
  assert.equal(migrateLegacyRoutes(s), 1); assert.equal(migrateLegacyRoutes(s), 0, 'idempotent'); assert.ok(listRoutes(s, 1).some((x) => x.accountId === 'fb:T'));
  assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM source_destinations')!.n, 1, 'legacy table kept');
  assert.equal(routeVerdict(s, 1, tid, 'facebook_reels').ok, true);
});

test('owner example: 4 supported routes resolve exactly, Pinterest refused (no adapter), no duplicate (clip,platform,account), one failed destination does not block the others', async () => {
  const { cfg, s } = world();
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref) VALUES ('pin:T','pinterest','pin','Team Unknown','team','sec')`);
  for (const [pl, acc] of [['youtube_shorts', 'yt:D'], ['instagram_reels', 'ig:D'], ['instagram_reels', 'ig:T'], ['facebook_reels', 'fb:T']] as const) addRoute(s, { sourceId: 1, platform: pl, accountId: acc });
  assert.throws(() => addRoute(s, { sourceId: 1, platform: 'pinterest', accountId: 'pin:T' }), /invalid|not found/, 'unsupported platform is never enabled');
  await automationTick(s, cfg);
  const first = s.all<{ platform: string; destination_id: string; clip_id: number }>(`SELECT platform, destination_id, clip_id FROM uploads ORDER BY id`);
  assert.equal(first.length, 4, JSON.stringify(first));
  const ig = s.get<{ id: number }>(`SELECT id FROM uploads WHERE destination_id='ig:T'`)!.id; s.exec(`UPDATE uploads SET state='FAILED', error='boom' WHERE id=?`, ig);
  await automationTick(s, cfg); await automationTick(s, cfg);
  const all = s.all<{ platform: string; destination_id: string; clip_id: number; state: string }>(`SELECT platform, destination_id, clip_id, state FROM uploads`);
  assert.equal(new Set(all.map((u) => `${u.clip_id}|${u.platform}|${u.destination_id}`)).size, all.length, 'no duplicate (clip, platform, account)');
  assert.equal(all.find((u) => u.destination_id === 'ig:T' && u.clip_id === first.find((f) => f.destination_id === 'ig:T')!.clip_id)!.state, 'FAILED', 'failed job stays failed independently');
  for (const d of ['yt:D', 'ig:D', 'fb:T']) assert.ok(all.filter((u) => u.destination_id === d).length >= 1, `${d} still has its own job`);
});

test('owner rule (Dec 22): source assigned to Main (channel 1) + route to Yashh-like channel 2 => ONLY the routed job (channel_id=2, its own destination); nothing is queued for Main', async () => {
  const { cfg, s } = world(); s.exec(`UPDATE sources SET channel_id=1 WHERE id=1`);
  const decider = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='decider'")!.id;
  addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' });
  assert.equal(routeDiagnostics(s, cfg).find((d) => d.accountId === 'yt:D')!.channelId, decider);
  await automationTick(s, cfg);
  const j = s.all<{ channel_id: number; destination_id: string | null; platform: string }>(`SELECT channel_id, destination_id, platform FROM uploads WHERE platform='youtube_shorts' ORDER BY id`);
  assert.ok(!j.some((x) => x.channel_id === 1), 'a routed source never leaks to its own channel: ' + JSON.stringify(j));
  assert.ok(j.some((x) => x.channel_id === decider && x.destination_id === 'yt:D'), 'routed job has channel_id=' + decider + ': ' + JSON.stringify(j));
});

test('routes-audit gives the exact reason a route is not queuing (disconnected account / unknown channel slug / no clip ready)', async () => {
  const { cfg, s } = world(); addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' });
  s.exec(`UPDATE destinations SET status='disconnected' WHERE id='yt:D'`); assert.match(routeDiagnostics(s, cfg)[0]!.verdict, /disconnected/);
  s.exec(`UPDATE destinations SET status='connected', channel_slug='nope' WHERE id='yt:D'`); assert.match(routeDiagnostics(s, cfg)[0]!.verdict, /no channel with that slug/);
  s.exec(`UPDATE destinations SET channel_slug='decider' WHERE id='yt:D'`); s.exec(`UPDATE clips SET qc_pass=0`); assert.match(routeDiagnostics(s, cfg)[0]!.verdict, /no clip ready/);
  s.exec(`UPDATE clips SET qc_pass=1`); const d = routeDiagnostics(s, cfg)[0]!; assert.equal(d.verdict, 'ok'); assert.equal(d.eligibleClips, 4);
});

test('a reconnect brings routes back by itself: a temporary disconnect never leaves routes switched off', async () => {
  const { cfg, s } = world(); addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  s.exec(`UPDATE destinations SET status='disconnected' WHERE id='ig:T'`); assert.match(routeDiagnostics(s, cfg)[0]!.verdict, /disconnected/); assert.equal(listRoutes(s, 1)[0]!.enabled, true, 'route flag untouched');
  s.exec(`UPDATE destinations SET status='connected' WHERE id='ig:T'`); assert.equal(routeDiagnostics(s, cfg)[0]!.verdict, 'ok');
});

test('REAL-WORLD BUG: source with a saved policy (watched-channel default) + a matrix route => route counts as permission (was "channel ki permission nahi di gayi")', async () => {
  const { cfg, s } = world();
  setSourcePolicy(s, 1, NEW_SOURCE_POLICY); // what every new watched-channel source gets: open + skipOwn
  const team = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='team'")!.id;
  assert.equal(sourceAllows(s, 1, team, 'instagram_reels').ok, false, 'no route yet => blocked');
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  assert.equal(sourceAllows(s, 1, team, 'instagram_reels').ok, true, 'route = permission');
  const d = routeDiagnostics(s, cfg).find((r) => r.accountId === 'ig:T')!; assert.doesNotMatch(d.verdict, /permission/, d.verdict);
  await automationTick(s, cfg); const j = jobs(s); assert.ok(j.some((x) => x.destination_id === 'ig:T'), JSON.stringify(j));
  // an exclusive own_only source stays exclusive even with a route (owner's explicit stricter setting)
  setSourcePolicy(s, 1, { mode: 'own_only' }); assert.equal(sourceAllows(s, 1, team, 'instagram_reels').ok, false);
});

test('addRoute warns when the account has no channel (channel_slug empty) - the route could never publish', () => {
  const { s } = world(); s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref) VALUES ('ig:X','instagram','X','Orphan IG',NULL,'sec')`);
  const r = addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:X' }); assert.equal(r.created, true); assert.match(r.warning ?? '', /channel se juda nahi/);
  assert.equal(addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' }).warning, undefined);
});

test('removing a route stops its already-queued (pending) job: MAPPING_REMOVED, nothing leaves, nothing deleted', async () => {
  const { cfg, s } = world();
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  await automationTick(s, cfg);
  const before = s.all<{ id: number; origin: string | null }>('SELECT id, origin FROM uploads'); assert.ok(before.length > 0); assert.ok(before.every((x) => x.origin === 'route'));
  s.exec('DELETE FROM source_routes WHERE source_id=1');
  const { advance } = await import('../src/publish/service.ts');
  const r = await advance(s, cfg, before[0]!.id); assert.equal((r as { blocked?: string }).blocked, 'MAPPING_REMOVED');
  assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n, before.length, 'jobs kept');
});

test('routing guarantees: repeated legacy copy never duplicates; a removed route stays removed; unrelated + manual jobs are not touched by MAPPING_REMOVED; disconnected account is named, never rerouted', async () => {
  const { cfg, s } = world();
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (2,'local','u2')`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (2,2,'/v2','f2')`);
  const chId = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='team'")!.id;
  s.exec(`INSERT INTO source_destinations(source_id, channel_id, platform, enabled) VALUES (1,?,'instagram_reels',1)`, chId);
  assert.equal(migrateLegacyRoutes(s), 1); for (let i = 0; i < 3; i++) migrateLegacyRoutes(s); assert.equal(listRoutes(s, 1).length, 1, 'opening the matrix repeatedly never duplicates');
  s.exec('DELETE FROM source_routes WHERE source_id=1'); migrateLegacyRoutes(s); assert.equal(listRoutes(s, 1).length, 0, 'removed route does not come back');
  // two sources, two routes; remove only source 1's route
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (50,2,0,10,.9,'c50')`);
  s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass, review, edited_path, metadata_json) SELECT 50, 50, 'o50', qc_pass, review, edited_path, metadata_json FROM clips WHERE id=1`);
  addRoute(s, { sourceId: 2, platform: 'instagram_reels', accountId: 'ig:T' });
  await automationTick(s, cfg); s.exec(`UPDATE destinations SET status='connected'`); await automationTick(s, cfg); // (fake credentials get the account marked disconnected after tick 1) routes are served one pick per account per tick, round-robin over the sources
  const up = (src: number) => s.get<{ id: number }>(`SELECT u.id FROM uploads u JOIN clips c ON c.id=u.clip_id JOIN candidates k ON k.id=c.candidate_id JOIN videos v ON v.id=k.video_id WHERE v.source_id=? ORDER BY u.id LIMIT 1`, src)!.id;
  const mp4 = join(tmpDir(), 'e.mp4'); execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=360x640:d=2:r=30', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', mp4]); s.exec('UPDATE clips SET edited_path=?', mp4);
  const u1 = up(1), u2 = up(2); (await import('../src/accounts/routes.ts')).clearRoutes(s, [1], true);
  const { advance } = await import('../src/publish/service.ts');
  assert.equal(((await advance(s, cfg, u1)) as { blocked?: string }).blocked, 'MAPPING_REMOVED');
  const r2 = (await advance(s, cfg, u2)) as { blocked?: string }; assert.ok(!/MAPPING_REMOVED/.test(r2.blocked ?? ''), 'unrelated source job untouched: ' + r2.blocked);
  assert.match(r2.blocked ?? '', /disconnected/i, 'the real account problem is named'); assert.equal(s.get<{ d: string }>('SELECT destination_id d FROM uploads WHERE id=?', u2)!.d, 'ig:T', 'never rerouted to another account');
  s.exec(`UPDATE uploads SET origin='manual' WHERE id=?`, u1); assert.ok(!/MAPPING_REMOVED/.test(((await advance(s, cfg, u1)) as { blocked?: string }).blocked ?? ''), 'manual jobs are independent of routes');
});

test('cancelUnroutableUploads: queued uploads whose route was removed are CANCELLED at once (not left as MAPPING_REMOVED); live-route uploads untouched; rows kept', async () => {
  const { cfg, s } = world();
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  await automationTick(s, cfg);
  const { cancelUnroutableUploads } = await import('../src/publish/service.ts');
  const n0 = s.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n; assert.ok(n0 > 0);
  assert.equal(cancelUnroutableUploads(s), 0, 'healthy route: nothing cancelled');
  s.exec('DELETE FROM source_routes WHERE source_id=1');
  assert.ok(cancelUnroutableUploads(s) > 0);
  assert.equal(s.get<{ n: number }>(`SELECT COUNT(*) n FROM uploads WHERE state='CANCELLED'`)!.n > 0, true);
  assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n, n0, 'rows kept');
  assert.equal(cancelUnroutableUploads(s), 0, 'idempotent');
});

test('REGRESSION (owner Dec 26): accounts the owner did NOT select never get uploads - legacy mappings / channel lock are ignored once a source has routes', async () => {
  const { cfg, s } = world();
  const team = s.get<{ id: number }>(`SELECT id FROM channels WHERE slug='team'`)!.id; const dec = s.get<{ id: number }>(`SELECT id FROM channels WHERE slug='decider'`)!.id;
  s.exec(`UPDATE sources SET channel_id=? WHERE id=1`, dec); // hard channel lock to Decider
  s.exec(`INSERT INTO source_destinations(source_id, channel_id, platform, enabled, priority, delay_min) VALUES (1,?,?,1,0,0)`, team, 'instagram_reels'); // old mapping nobody removed
  s.exec(`INSERT INTO source_destinations(source_id, channel_id, platform, enabled, priority, delay_min) VALUES (1,?,?,1,0,0)`, team, 'facebook_reels');
  addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' }); // the ONLY selection
  await automationTick(s, cfg);
  assert.deepEqual(jobs(s).map((x) => `${x.platform}>${x.destination_id}`), ['youtube_shorts>yt:D'], JSON.stringify(jobs(s)));
  assert.equal(routeVerdict(s, 1, team, 'instagram_reels').ok, false); assert.equal(routeVerdict(s, 1, dec, 'instagram_reels').ok, false, 'locked channel is not a selection either');
});

test('REGRESSION (owner Dec 26): an already-queued automatic upload to an account that is not selected is cancelled by the sweep', async () => {
  const { s } = world(); const { cancelUnroutableUploads } = await import('../src/publish/service.ts');
  const team = s.get<{ id: number }>(`SELECT id FROM channels WHERE slug='team'`)!.id;
  addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' });
  s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, origin) VALUES (1,'instagram_reels','UPLOAD_PENDING','k-legacy',?, 'mapping')`, team);
  s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, origin) VALUES (2,'instagram_reels','UPLOAD_PENDING','k-null',?, NULL)`, team);
  s.exec(`INSERT INTO uploads(clip_id, platform, state, idempotency_key, channel_id, destination_id, origin) VALUES (3,'youtube_shorts','UPLOAD_PENDING','k-ok',2,'yt:D','route')`);
  assert.equal(cancelUnroutableUploads(s), 2);
  assert.deepEqual(s.all<{ s: string }>('SELECT state s FROM uploads ORDER BY id').map((x) => x.s), ['CANCELLED', 'CANCELLED', 'UPLOAD_PENDING']);
});
