import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { testConfig } from './helpers.ts';
import { tokenHealth, tokenHealthTick, readTokenIssues } from '../src/ops/tokenhealth.ts';

test('expired destination is reported with its name + routes; healthy/disabled ones are not; tick throttles to 6 h and stores items', async () => {
  const cfg = testConfig(); const s = new Store(cfg.dbPath);
  s.exec(`INSERT INTO destinations(id,platform,external_id,name,secret_ref,status) VALUES('fb:1','facebook','1','Anime Akkio','facebook','expired'),('fb:2','facebook','2','Okay Page','facebook','connected'),('fb:3','facebook','3','Off Page','facebook','expired')`);
  s.exec(`UPDATE destinations SET enabled=0 WHERE id='fb:3'`);
  const t = tokenHealth(s, cfg); assert.equal(t.length, 1); assert.match(t[0]!.text, /Anime Akkio.*expire.*Reconnect/); assert.equal(t[0]!.level, 'bad');
  const now = Date.now(); const a = await tokenHealthTick(s, cfg, now); assert.equal(a.length, 1); assert.equal(readTokenIssues(s).length, 1);
  s.exec(`UPDATE destinations SET status='connected' WHERE id='fb:1'`);
  assert.equal((await tokenHealthTick(s, cfg, now + 3_600_000)).length, 1, 'inside 6 h: cached'); assert.equal((await tokenHealthTick(s, cfg, now + 7 * 3_600_000)).length, 0, 'after 6 h: re-checked, fixed');
  s.close();
});
