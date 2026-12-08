import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { secretsFor } from '../src/publish/service.ts';
import { fixNow } from '../src/ops/fixnow.ts';
import { addRoute } from '../src/accounts/routes.ts';
import { adoptUnassignedAccounts } from '../src/accounts/adopt.ts';
import { tmpDir } from './helpers.ts';

test('Fix Now wizard: lists what is broken per step, and is healthy only when every step passes', () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const s = new Store(':memory:');
  secretsFor(cfg).write('meta-pages', { user_token: 'u'.repeat(20), perms: [], pages: [{ id: 'P1', name: 'Anime Akkio', ig_user_id: null, access_token: 't'.repeat(20) }] });
  s.exec(`INSERT INTO sources(id, kind, uri, title) VALUES (1,'youtube_channel','u1','Total Gaming')`);
  let r = fixNow(s, cfg); assert.equal(r.healthy, false); assert.equal(r.steps.find((x) => x.key === 'routes')!.items[0]!.label, 'Total Gaming'); assert.match(r.steps.find((x) => x.key === 'routes')!.items[0]!.hint, /NO ROUTES/);
  addRoute(s, { sourceId: 1, platform: 'facebook_reels', accountId: 'fb:P1' });
  r = fixNow(s, cfg); assert.equal(r.steps.find((x) => x.key === 'routes')!.ok, true); const ch = r.steps.find((x) => x.key === 'channels')!; assert.equal(ch.ok, false); assert.match(ch.items[0]!.label, /Anime Akkio/);
  assert.equal(r.healthy, false);
  adoptUnassignedAccounts(s, cfg, true); r = fixNow(s, cfg); assert.deepEqual(r.steps.filter((x) => !x.ok).map((x) => x.key), [], JSON.stringify(r.steps)); assert.equal(r.healthy, true);
});
