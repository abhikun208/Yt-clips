import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { tmpDir } from './helpers.ts';
import { detachOrphanRoutes } from '../src/accounts/routes.ts';
import { join } from 'node:path';

test('orphan routes (deleted/archived account) are reported in dry-run and only DISABLED on apply; healthy routes untouched', () => {
  const store = new Store(join(tmpDir(), 'a.sqlite'));
  store.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'local','x')`);
  store.exec(`INSERT INTO destinations (id,platform,external_id,name,secret_ref,status) VALUES ('ok','youtube','x','Good','s','connected'),('arc','youtube','y','Old','s','archived')`);
  store.exec(`INSERT INTO source_routes (source_id,platform,account_id,enabled) VALUES (1,'youtube_shorts','ok',1),(1,'youtube_shorts','arc',1),(1,'youtube_shorts','gone',1)`);
  const dry = detachOrphanRoutes(store); assert.equal(dry.orphans.length, 2); assert.equal(dry.disabled, 0);
  assert.equal(store.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes WHERE enabled=1')!.n, 3);
  const r = detachOrphanRoutes(store, true); assert.equal(r.disabled, 2);
  assert.equal(store.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes WHERE enabled=1')!.n, 1);
  assert.equal(store.get<{ n: number }>('SELECT COUNT(*) n FROM source_routes')!.n, 3, 'nothing deleted');
});
