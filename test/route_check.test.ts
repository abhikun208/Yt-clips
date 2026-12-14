import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { secretsFor } from '../src/publish/service.ts';
import { syncDestinations } from '../src/accounts/destinations.ts';
import { addRoute } from '../src/accounts/routes.ts';
import { validateRoutes, unblockClips } from '../src/ops/routecheck.ts';
import { tmpDir } from './helpers.ts';

const world = () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms: ['facebook_reels', 'instagram_reels'], blockGenericMetadata: false } } }); const s = new Store(':memory:');
  secretsFor(cfg).write('meta-pages', { user_token: 'u'.repeat(20), perms: [], pages: [{ id: 'P1', name: 'Anime Akkio', ig_user_id: 'I1', access_token: 't'.repeat(20) }] }); syncDestinations(s, cfg);
  for (const id of [1, 2]) { s.exec(`INSERT INTO sources(id, kind, uri, title) VALUES (?, 'youtube_channel', ?, ?)`, id, `u${id}`, id === 1 ? 'Desi Gamers' : 'Total Gaming'); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (?,?,?,?)`, id, id, `/v${id}`, `f${id}`);
    for (let i = 1; i <= 5; i++) { const cid = id * 10 + i; s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,?,0,10,.9,?)`, cid, id, `c${cid}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, edited_path, metadata_json, qc_pass, state) VALUES (?,?,?,?,?,1,'RENDERED')`, cid, cid, `o${cid}`, '/e.mp4', JSON.stringify({ title: `Clip ${cid} free fire`, description: 'd', hashtags: ['#a'] })); } }
  return { cfg, s };
};

test('validate-routes names the exact cause; --fix repairs the channel-less account; unblock-clips queues the waiting clips and audits each id; sources with no route stay honestly blocked', () => {
  const { cfg, s } = world();
  addRoute(s, { sourceId: 1, platform: 'facebook_reels', accountId: 'fb:P1' }); // UI shows this route, but the Page has no channel (channel_slug "")
  const r0 = validateRoutes(s, cfg); assert.equal(r0.mismatches.length, 1); assert.match(r0.mismatches[0]!.why, /channel_slug/); assert.match(r0.mismatches[0]!.fix, /validate-routes --fix/);
  assert.deepEqual(r0.unroutedSources.map((u) => u.id), [2], 'source 2 has no route at all');
  assert.equal(unblockClips(s, cfg).queued, 0, 'nothing is queueable before the repair');
  const r1 = validateRoutes(s, cfg, { fix: true }); assert.equal(r1.mismatches.length, 0, JSON.stringify(r1.mismatches)); assert.equal(r1.fixed.adopted.length, 1);
  const dry = unblockClips(s, cfg, { dry: true }); assert.equal(dry.dryRun, true); assert.ok(dry.eligibleBefore >= 5); assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n, 0, 'dry run queues nothing');
  const u = unblockClips(s, cfg); assert.ok(u.queued >= 1, JSON.stringify(u)); assert.ok(u.clips.every((c) => c.account === 'fb:P1' && c.platform === 'facebook_reels'));
  assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM uploads')!.n, u.queued); assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM clips')!.n, 10, 'no clip deleted');
  assert.ok(JSON.parse(s.get<{ v: string }>(`SELECT v FROM kv WHERE k='unblock:log'`)!.v).length >= 1, 'audit log written');
  assert.deepEqual(u.stillNoRoute.map((x) => x.id), [2], 'source 2 still needs a route from the owner');
  assert.equal(validateRoutes(s, cfg, { fix: true }).fixed.adopted.length, 0, 'idempotent');
});

test('source with NO channel of its own + skipOwn policy: a Routing-matrix route into the Main-channel account is allowed (it used to say "koi channel chuna nahi hai"); an unrelated source stays blocked', async () => {
  const { setSourcePolicy } = await import('../src/accounts/sourcepolicy.ts'); const { routeDiagnostics } = await import('../src/publish/service.ts');
  const { cfg, s } = world(); s.exec(`UPDATE destinations SET channel_slug='main' WHERE id='fb:P1'`);
  setSourcePolicy(s, 1, { mode: 'open', skipOwn: true }); setSourcePolicy(s, 2, { mode: 'open', skipOwn: true });
  addRoute(s, { sourceId: 1, platform: 'facebook_reels', accountId: 'fb:P1' });
  const d = routeDiagnostics(s, cfg).filter((x) => x.sourceId === 1); assert.equal(d.length, 1); assert.equal(d[0]!.verdict, 'ok', d[0]!.verdict);
  const { sourceAllows } = await import('../src/accounts/sourcepolicy.ts'); const mainId = s.get<{ id: number }>(`SELECT id FROM channels WHERE slug='main'`)!.id;
  assert.equal(sourceAllows(s, 2, mainId, 'facebook_reels', true).ok, false, 'source 2 has no route: still blocked by its skipOwn policy');
});

test('adopt reuses a channel that already carries the Page name (no duplicate channel)', async () => {
  const { adoptUnassignedAccounts } = await import('../src/accounts/adopt.ts'); const { createChannel } = await import('../src/channels.ts');
  const { cfg, s } = world(); createChannel(s, { name: 'Anime Akkio' }, () => true); addRoute(s, { sourceId: 1, platform: 'facebook_reels', accountId: 'fb:P1' });
  const r = adoptUnassignedAccounts(s, cfg, true); assert.equal(r[0]!.channel, 'anime-akkio'); assert.equal(r[0]!.created, false); assert.equal(s.get<{ n: number }>(`SELECT COUNT(*) n FROM channels WHERE name LIKE 'Anime Akkio%'`)!.n, 1, 'no duplicate "anime-akkio-2"');
});

test('fresh clone: account mapped to channel "anime-akkio" but the DB has no such channel -> the channel is recreated under the SAME slug (dry-run changes nothing, second run is a no-op)', async () => {
  const { healDanglingChannels } = await import('../src/accounts/adopt.ts');
  const { cfg, s } = world(); void cfg; s.exec(`UPDATE destinations SET channel_slug='anime-akkio' WHERE id IN ('fb:P1')`);
  assert.equal(s.get('SELECT 1 FROM channels WHERE slug=?', 'anime-akkio'), undefined);
  const dry = healDanglingChannels(s, false); assert.equal(dry.length, 1); assert.equal(dry[0]!.created, false); assert.equal(s.get('SELECT 1 FROM channels WHERE slug=?', 'anime-akkio'), undefined, 'dry run writes nothing');
  const a = healDanglingChannels(s, true); assert.equal(a[0]!.slug, 'anime-akkio'); assert.equal(a[0]!.created, true);
  assert.ok(s.get('SELECT 1 FROM channels WHERE slug=?', 'anime-akkio')); assert.equal(healDanglingChannels(s, true).length, 0, 'idempotent');
  assert.ok(s.get<{ n: number }>(`SELECT COUNT(*) n FROM channels`)!.n >= 2, 'main + recreated, nothing removed');
});

test('automationTick itself heals a dangling channel_slug (no waiting for the hourly adopt) so "route not queued" stops after a restart', async () => {
  const { automationTick } = await import('../src/publish/service.ts');
  const { cfg, s } = world(); s.exec(`UPDATE destinations SET channel_slug='anime-akkio' WHERE id IN ('fb:P1')`);
  assert.equal(s.get('SELECT 1 FROM channels WHERE slug=?', 'anime-akkio'), undefined);
  await automationTick(s, cfg);
  assert.ok(s.get('SELECT 1 FROM channels WHERE slug=?', 'anime-akkio'), 'channel recreated by the tick');
  const { routeDiagnostics } = await import('../src/publish/service.ts'); assert.ok(!routeDiagnostics(s, cfg).some((d) => /no channel with that slug/.test(d.verdict)));
});
