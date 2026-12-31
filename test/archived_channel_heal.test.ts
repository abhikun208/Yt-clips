import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { healDanglingChannels } from '../src/accounts/adopt.ts';
import { routeDiagnostics } from '../src/publish/service.ts';
import { testConfig } from './helpers.ts';

test('r165 Anime Akkio case: a channel the owner archived STAYS archived (its routes are switched off, nothing deleted); a channel row that is missing is recreated', () => {
  const cfg = testConfig(); const s = new Store(':memory:');
  s.exec(`INSERT INTO channels(slug,name,profile,config_json,archived) VALUES ('anime-akkio','Anime Akkio','general','{}',1),('old-one','Old','general','{}',1)`);
  s.exec(`INSERT INTO sources(id,kind,uri,title) VALUES (1,'youtube_channel','u','S')`);
  s.exec(`INSERT INTO destinations(id,platform,name,external_id,secret_ref,status,enabled,channel_slug) VALUES ('fb:976','facebook','Anime Akkio','976','s','connected',1,'anime-akkio'),('ig:178','instagram','Anime Akkio (Instagram)','178','s','connected',1,'anime-akkio'),('fb:5','facebook','Gone Page','5','s','connected',1,'gone-page')`);
  s.exec(`INSERT INTO source_routes(source_id,platform,account_id,enabled) VALUES (1,'facebook_reels','fb:976',1),(1,'instagram_reels','ig:178',1),(1,'facebook_reels','fb:5',1)`);
  const before = routeDiagnostics(s, cfg).filter((d) => /no channel with that slug/.test(d.verdict)).length; assert.equal(before, 3);
  const dry = healDanglingChannels(s, false); assert.ok(dry.some((x) => x.slug === 'anime-akkio')); assert.equal(s.get<{ archived: number }>(`SELECT archived FROM channels WHERE slug='anime-akkio'`)!.archived, 1, 'dry run changes nothing');
  healDanglingChannels(s, true);
  assert.equal(s.get<{ archived: number }>(`SELECT archived FROM channels WHERE slug='anime-akkio'`)!.archived, 1, 'removed stays removed');
  assert.equal(s.get<{ n: number }>(`SELECT count(*) n FROM source_routes WHERE enabled=1 AND account_id IN ('fb:976','ig:178')`)!.n, 0, 'routes to the removed channel are off'); assert.equal(s.get<{ n: number }>(`SELECT count(*) n FROM source_routes WHERE account_id IN ('fb:976','ig:178')`)!.n, 2, 'route rows kept (reversible)');
  assert.equal(s.get<{ archived: number }>(`SELECT archived FROM channels WHERE slug='old-one'`)!.archived, 1, 'unrelated archived channel untouched');
  assert.equal(s.get<{ n: number }>(`SELECT count(*) n FROM channels WHERE slug LIKE 'anime-akkio%'`)!.n, 1, 'no duplicate');
  assert.ok(s.get(`SELECT 1 FROM channels WHERE slug='gone-page' AND archived=0`), 'missing channel recreated');
  assert.ok(!routeDiagnostics(s, cfg).some((d) => d.accountId === 'ig:178' && /OK|queued|ready/i.test(d.verdict)), 'no route is reported healthy for the removed channel');
});
