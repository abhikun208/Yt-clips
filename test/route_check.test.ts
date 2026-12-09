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
