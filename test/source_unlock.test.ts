import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { addYoutubeSource } from '../src/sources/youtube.ts';
import { sourceAllows } from '../src/accounts/sourcepolicy.ts';
import { addRoute } from '../src/accounts/routes.ts';

test('source added without a channel is UNASSIGNED (no Main lock); only a route lets it publish', () => {
  const s = new Store(':memory:');
  s.exec(`INSERT OR IGNORE INTO channels(slug, name) VALUES ('main','Main'), ('yashh','Yashh Comedy')`);
  const yid = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='yashh'")!.id;
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, status, enabled, secret_ref) VALUES ('yt:Y','youtube','Y','Yashh','yashh','connected',1,'sec')`);
  const r = addYoutubeSource(s, 'https://www.youtube.com/@carryislive', true, undefined, { unassigned: true });
  assert.equal(s.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', r.id)!.channel_id, null, 'no lock');
  assert.equal(sourceAllows(s, r.id, yid, 'youtube_shorts').ok, false, 'no route => blocked, no fallback to Main');
  addRoute(s, { sourceId: r.id, platform: 'youtube_shorts', accountId: 'yt:Y' });
  assert.equal(sourceAllows(s, r.id, yid, 'youtube_shorts').ok, true, 'route => allowed');
  // default (old callers / CLI) behaviour unchanged: still main
  const r2 = addYoutubeSource(s, 'https://www.youtube.com/@other', true); assert.ok(s.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=?', r2.id)!.channel_id);
});

import { unlockSources, clearRoutes } from '../src/accounts/routes.ts';
test('unlockSources: dry-run changes nothing; apply with keepRoutes makes routes from the lock, then clears it (no jobs/routes deleted, idempotent)', () => {
  const s = new Store(':memory:');
  s.exec(`INSERT OR IGNORE INTO channels(slug, name) VALUES ('main','Main'), ('yashh','Yashh Comedy')`); const yid = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='yashh'")!.id;
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, status, enabled, secret_ref) VALUES ('yt:Y','youtube','Y','Yashh YT','yashh','connected',1,'sec'), ('ig:Y','instagram','I','Yashh IG','yashh','connected',1,'sec')`);
  s.exec(`INSERT INTO sources(id, kind, uri, title, authorized, status, channel_id) VALUES (33,'youtube_channel','u33','Carry',1,'active',?)`, yid);
  const dry = unlockSources(s, [], false); assert.equal(dry.length, 1); assert.equal(dry[0]!.routes.length, 2);
  assert.equal(s.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=33')!.channel_id, yid, 'dry-run keeps the lock'); assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes')!.n, 0);
  const ap = unlockSources(s, [33], true, true); assert.deepEqual(ap[0]!.routesCreated!.sort(), ['ig:Y', 'yt:Y']);
  assert.equal(s.get<{ channel_id: number | null }>('SELECT channel_id FROM sources WHERE id=33')!.channel_id, null); assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes')!.n, 2);
  assert.equal(unlockSources(s, [33], true).length, 0, 'already unlocked => nothing to do');
});

test('unlock default creates NO routes (idle until mapped); clearRoutes dry-run/apply never touches jobs', () => {
  const s = new Store(':memory:');
  s.exec(`INSERT OR IGNORE INTO channels(slug, name) VALUES ('main','Main')`); const mid = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='main'")!.id;
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, status, enabled, secret_ref) VALUES ('yt:M','youtube','M','Main YT','main','connected',1,'sec')`);
  s.exec(`INSERT INTO sources(id, kind, uri, title, authorized, status, channel_id) VALUES (5,'youtube_channel','u5','X',1,'active',?)`, mid);
  unlockSources(s, [5], true);
  assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes')!.n, 0, 'no auto route to Main');
  assert.equal(sourceAllows(s, 5, mid, 'youtube_shorts').ok, false, 'idle until mapped');
  addRoute(s, { sourceId: 5, platform: 'youtube_shorts', accountId: 'yt:M' });
  assert.equal(clearRoutes(s, [], false)[0]!.routes.length, 1); assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes')!.n, 1, 'dry-run');
  clearRoutes(s, [], true); assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes')!.n, 0);
});

import { migrateLegacyRoutes } from '../src/accounts/routes.ts';
test('routes-clear also switches OFF legacy mappings and the legacy->route copy is one-time (a cleared route never comes back)', () => {
  const s = new Store(':memory:');
  s.exec(`INSERT OR IGNORE INTO channels(slug, name) VALUES ('main','Main'), ('yashh','Yashh')`); const yid = s.get<{ id: number }>("SELECT id FROM channels WHERE slug='yashh'")!.id;
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, status, enabled, secret_ref) VALUES ('yt:Y','youtube','Y','Yashh YT','yashh','connected',1,'sec')`);
  s.exec(`INSERT INTO sources(id, kind, uri, title, authorized, status) VALUES (7,'youtube_channel','u7','Z',1,'active')`);
  s.exec(`INSERT INTO source_destinations(source_id, channel_id, platform, enabled) VALUES (7,?,'youtube_shorts',1)`, yid);
  assert.equal(migrateLegacyRoutes(s), 1);
  const dry = clearRoutes(s, [], false); assert.equal(dry[0]!.routes.length, 1); assert.equal(dry[0]!.legacyMappings, true);
  assert.equal(s.get<{ e: number }>('SELECT enabled e FROM source_destinations WHERE source_id=7')!.e, 1, 'dry-run changes nothing');
  clearRoutes(s, [], true);
  assert.equal(s.get<{ e: number }>('SELECT enabled e FROM source_destinations WHERE source_id=7')!.e, 0, 'legacy off, row kept');
  assert.equal(migrateLegacyRoutes(s), 0); assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes')!.n, 0, 'nothing resurrects');
  s.exec(`UPDATE source_destinations SET enabled=1 WHERE source_id=7`); assert.equal(migrateLegacyRoutes(s), 0, 'one-time: later legacy edits are not copied');
});
