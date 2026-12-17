import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir } from './helpers.ts';
import { Store } from '../src/db.ts';

test('an existing database (older user_version) gets live_skips on open, data kept', () => {
  const p = join(tmpDir(), 'old.sqlite');
  const s0 = new Store(p); s0.exec(`INSERT INTO kv(k,v) VALUES ('keep','me')`); s0.close();
  const top = (new DatabaseSync(p).prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const raw = new DatabaseSync(p); raw.exec('DROP TABLE live_skips; PRAGMA user_version=' + (top - 1)); raw.close(); // simulate pre-live_skips DB state (schema is idempotent)
  const raw2 = new DatabaseSync(p); const v = (raw2.prepare('PRAGMA user_version').get() as { user_version: number }).user_version; raw2.close(); assert.equal(v, top - 1);
  const s = new Store(p);
  assert.ok(s.get(`SELECT name FROM sqlite_master WHERE name='live_skips'`));
  assert.equal(s.get<{ v: string }>(`SELECT v FROM kv WHERE k='keep'`)?.v, 'me');
  s.close();
});
