import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { addRoute, sourceHasDestination } from '../src/accounts/routes.ts';
import { publishAudit } from '../src/publish/audit.ts';
import { tmpDir } from './helpers.ts';

test('route-first: a source with no route/mapping/own channel has no destination (auto-download is skipped); a route makes it eligible', () => {
  const s = new Store(':memory:');
  s.exec(`INSERT INTO channels(slug, name) VALUES ('t','Team')`);
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref) VALUES ('ig:T','instagram','ig:T','Team IG','t','x')`);
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'youtube_channel','u1')`);
  assert.equal(sourceHasDestination(s, 1), false);
  addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:T' });
  assert.equal(sourceHasDestination(s, 1), true);
  s.exec(`INSERT INTO sources(id, kind, uri, channel_id) VALUES (2,'youtube_channel','u2',1)`); assert.equal(sourceHasDestination(s, 2), true, 'own channel counts');
});
test('audit: a never-connected platform that nothing routes to is not listed as broken', () => {
  const s = new Store(':memory:'); const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() });
  s.exec(`INSERT INTO channels(slug, name, config_json) VALUES ('youtube-account-2','Yashh Comedy', '{"platforms":["instagram_reels","facebook_reels"]}')`);
  const a = publishAudit(s, cfg);
  assert.ok(!a.platforms.some((p) => p.channel === 'youtube-account-2' && p.delivery === 'BROKEN'), JSON.stringify(a.platforms));
});
