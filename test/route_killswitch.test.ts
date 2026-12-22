import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { addRoute, removeRoute, setRouteEnabled } from '../src/accounts/routes.ts';
import { testConfig } from './helpers.ts';

function seed() {
  const cfg = testConfig(); const store = new Store(cfg.dbPath);
  store.exec(`INSERT INTO sources(kind,uri,title,authorized,status) VALUES('local','/s','s',1,'done')`);
  store.exec(`INSERT INTO videos(id,source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES(1,1,'/p','fp',1,100,1920,1080,30,1,'DONE')`);
  store.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,category,fingerprint) VALUES(1,1,0,30,1,'general','f')`);
  store.exec(`INSERT INTO clips(id,candidate_id,output_id) VALUES(1,1,'o')`);
  store.exec(`INSERT INTO destinations(id,platform,external_id,name,secret_ref,status) VALUES('fb:1','facebook','1','Page','x','connected'),('ig:1','instagram','2','IG','x','connected')`);
  return store;
}
const up = (s: Store, plat: string, dest: string, state: string, origin: string, k: string) => s.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key,destination_id,origin) VALUES(1,?,?,?,?,?)`, plat, state, k, dest, origin).lastId;
const st = (s: Store, id: number) => s.get<{ state: string }>('SELECT state FROM uploads WHERE id=?', id)!.state;

test('removing / disabling a route cancels ONLY that route\'s not-yet-started uploads (no Facebook leak)', () => {
  const s = seed();
  const r1 = addRoute(s, { sourceId: 1, platform: 'facebook_reels', accountId: 'fb:1' }).id; const r2 = addRoute(s, { sourceId: 1, platform: 'instagram_reels', accountId: 'ig:1' }).id;
  const a = up(s, 'facebook_reels', 'fb:1', 'SCHEDULED_OR_APPROVED', 'route', 'a'), b = up(s, 'facebook_reels', 'fb:1', 'UPLOADING', 'route', 'b'), c = up(s, 'facebook_reels', 'fb:1', 'PUBLISHED', 'route', 'c');
  const d = up(s, 'facebook_reels', 'fb:1', 'QC_PASSED', 'manual', 'd'), e = up(s, 'instagram_reels', 'ig:1', 'SCHEDULED_OR_APPROVED', 'route', 'e');
  assert.ok(removeRoute(s, r1));
  assert.equal(st(s, a), 'CANCELLED'); assert.equal(st(s, b), 'UPLOADING'); assert.equal(st(s, c), 'PUBLISHED'); assert.equal(st(s, d), 'QC_PASSED'); assert.equal(st(s, e), 'SCHEDULED_OR_APPROVED');
  assert.ok(setRouteEnabled(s, r2, false)); assert.equal(st(s, e), 'CANCELLED');
});
