import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { secretsFor } from '../src/publish/service.ts';
import { syncDestinations } from '../src/accounts/destinations.ts';
import { adoptUnassignedAccounts } from '../src/accounts/adopt.ts';
import { addRoute } from '../src/accounts/routes.ts';
import { tmpDir } from './helpers.ts';

test('routed Meta Page without a channel: dry-run lists it, apply gives it its own channel (FB + IG), nothing else touched', () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const s = new Store(':memory:');
  secretsFor(cfg).write('meta-pages', { user_token: 'u'.repeat(20), perms: [], pages: [{ id: 'P1', name: 'Anime Akkio', ig_user_id: 'I1', access_token: 't'.repeat(20) }, { id: 'P2', name: 'Unrouted Page', ig_user_id: null, access_token: 't'.repeat(20) }] });
  syncDestinations(s, cfg);
  assert.equal(s.get<{ c: string | null }>(`SELECT channel_slug c FROM destinations WHERE id='fb:P1'`)!.c, null);
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'youtube_channel','u')`);
  addRoute(s, { sourceId: 1, platform: 'facebook_reels', accountId: 'fb:P1' }); addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:I1' });
  const before = s.get<{ n: number }>('SELECT COUNT(*) n FROM channels')!.n;
  const dry = adoptUnassignedAccounts(s, cfg, false); assert.equal(dry.length, 1); assert.equal(dry[0]!.pageName, 'Anime Akkio'); assert.equal(s.get<{ n: number }>('SELECT COUNT(*) n FROM channels')!.n, before, 'dry-run changes nothing');
  const r = adoptUnassignedAccounts(s, cfg, true); assert.equal(r[0]!.channel, 'anime-akkio'); assert.ok(!r[0]!.error, r[0]!.error);
  for (const id of ['fb:P1', 'ig:I1']) assert.equal(s.get<{ c: string }>('SELECT channel_slug c FROM destinations WHERE id=?', id)!.c, 'anime-akkio');
  assert.equal(s.get<{ c: string | null }>(`SELECT channel_slug c FROM destinations WHERE id='fb:P2'`)!.c, null, 'unrouted Page untouched');
  assert.equal(adoptUnassignedAccounts(s, cfg, true).length, 0, 'idempotent');
});
