import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { addManualDestination, listDestinations, syncDestinations, destPlatformOf } from '../src/accounts/destinations.ts';
import { addRoute } from '../src/accounts/routes.ts';
import { testConfig } from './helpers.ts';

test('Pinterest / Snapchat manual-post accounts can be added, survive sync, and take routes', () => {
  const cfg = testConfig(); const store = new Store(cfg.dbPath);
  store.exec(`INSERT INTO sources(kind,uri,title,authorized,status) VALUES('local','/s','s',1,'done')`);
  const slug = store.get<{ slug: string }>('SELECT slug FROM channels LIMIT 1')!.slug;
  const id = addManualDestination(store, { platform: 'pinterest', name: 'Yashh Pins', channelSlug: slug });
  assert.equal(destPlatformOf('pinterest'), 'pinterest');
  syncDestinations(store, cfg);
  const d = listDestinations(store, cfg).find((x) => x.id === id)!;
  assert.equal(d.status, 'connected'); assert.equal(d.name, 'Yashh Pins');
  assert.ok(addRoute(store, { sourceId: 1, platform: 'pinterest', accountId: id }).created);
  assert.throws(() => addRoute(store, { sourceId: 1, platform: 'snapchat', accountId: id }), /invalid/);
  assert.throws(() => addManualDestination(store, { platform: 'youtube', name: 'x', channelSlug: slug }), /invalid/);
  const sc = addManualDestination(store, { platform: 'snapchat', name: 'Yashh Snap', channelSlug: slug }); assert.notEqual(sc, id);
});
