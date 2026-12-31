import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { healDanglingChannels } from '../src/accounts/adopt.ts';
import { routeDiagnostics } from '../src/publish/service.ts';
import { testConfig } from './helpers.ts';

test('r166 Anime Akkio case: removing the YouTube side NEVER removes connected Facebook/Instagram - the channel becomes a hidden youtube-removed container, routes switched off by r165 are re-enabled once; a missing channel row is recreated', () => {
  const cfg = testConfig(); const s = new Store(':memory:');
  s.exec(`INSERT INTO channels(slug,name,profile,config_json,archived) VALUES ('anime-akkio','Anime Akkio','general','{}',1),('old-one','Old','general','{}',1)`);
  s.exec(`INSERT INTO sources(id,kind,uri,title) VALUES (1,'youtube_channel','u','S')`);
  s.exec(`INSERT INTO destinations(id,platform,name,external_id,secret_ref,status,enabled,channel_slug) VALUES ('fb:976','facebook','Anime Akkio','976','s','connected',1,'anime-akkio'),('ig:178','instagram','Anime Akkio (Instagram)','178','s','connected',1,'anime-akkio'),('fb:5','facebook','Gone Page','5','s','connected',1,'gone-page')`);
  s.exec(`INSERT INTO source_routes(source_id,platform,account_id,enabled) VALUES (1,'facebook_reels','fb:976',1),(1,'instagram_reels','ig:178',1),(1,'facebook_reels','fb:5',1)`);
  const before = routeDiagnostics(s, cfg).filter((d) => /no channel with that slug/.test(d.verdict)).length; assert.equal(before, 3);
  s.exec(`UPDATE source_routes SET enabled=0 WHERE account_id IN ('fb:976','ig:178')`); // what r165 did on the owner's phone
  const dry = healDanglingChannels(s, false); assert.ok(dry.some((x) => x.slug === 'anime-akkio')); assert.equal(s.get<{ archived: number }>(`SELECT archived FROM channels WHERE slug='anime-akkio'`)!.archived, 1, 'dry run changes nothing');
  healDanglingChannels(s, true);
  const ak = s.get<{ archived: number; config_json: string }>(`SELECT archived, config_json FROM channels WHERE slug='anime-akkio'`)!; assert.equal(ak.archived, 0); assert.equal(JSON.parse(ak.config_json).ytRemoved, true, 'hidden container, youtube removed');
  assert.equal(s.get<{ n: number }>(`SELECT count(*) n FROM source_routes WHERE enabled=1 AND account_id IN ('fb:976','ig:178')`)!.n, 2, 'FB + IG routes work again');
  healDanglingChannels(s, true); s.exec(`UPDATE source_routes SET enabled=0 WHERE account_id='ig:178'`); healDanglingChannels(s, true); assert.equal(s.get<{ n: number }>(`SELECT count(*) n FROM source_routes WHERE enabled=1 AND account_id='ig:178'`)!.n, 0, 'owner switching a route off later is respected (re-enable is one-time)');
  assert.equal(s.get<{ archived: number }>(`SELECT archived FROM channels WHERE slug='old-one'`)!.archived, 1, 'unrelated archived channel untouched');
  assert.equal(s.get<{ n: number }>(`SELECT count(*) n FROM channels WHERE slug LIKE 'anime-akkio%'`)!.n, 1, 'no duplicate');
  assert.ok(s.get(`SELECT 1 FROM channels WHERE slug='gone-page' AND archived=0`), 'missing channel recreated');
});
