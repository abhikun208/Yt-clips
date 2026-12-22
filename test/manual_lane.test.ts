import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { Store } from '../src/db.ts';
import { holdManualVideo, listManualVideos, sendManualVideo, sendNextManualVideo, manualHoldOn, setManualHold } from '../src/sources/local.ts';
import { testConfig } from './helpers.ts';

test('manual lane: held video waits, "send next" releases the OLDEST one by one, auto sources are not touched', () => {
  const cfg = testConfig(); const store = new Store(cfg.dbPath); mkdirSync(cfg.dirs.sources, { recursive: true });
  assert.equal(manualHoldOn(store), false); setManualHold(store, true); assert.equal(manualHoldOn(store), true);
  store.exec(`INSERT INTO sources(id,kind,uri,title,authorized,status) VALUES(1,'local','/a','a.mp4',1,'done'),(2,'local','/b','b.mp4',1,'done'),(3,'youtube','y','auto',1,'active')`);
  for (const [id, sid] of [[1, 1], [2, 2], [3, 3]] as const) { writeFileSync(`${cfg.dirs.sources}/v${id}.mp4`, 'x'); store.exec(`INSERT INTO videos(id,source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES(?,?,?,?,1,100,1920,1080,30,1,'NEW')`, id, sid, `${cfg.dirs.sources}/v${id}.mp4`, `fp${id}`); }
  holdManualVideo(store, 1); holdManualVideo(store, 2);
  assert.deepEqual(listManualVideos(store).map((v) => [v.id, v.held]).sort(), [[1, true], [2, true]]);
  assert.equal(store.get<{ state: string }>('SELECT state FROM videos WHERE id=3')!.state, 'NEW');
  assert.equal(sendNextManualVideo(store), 1); assert.equal(store.get<{ state: string }>('SELECT state FROM videos WHERE id=1')!.state, 'NEW');
  assert.equal(store.get<{ state: string }>('SELECT state FROM videos WHERE id=2')!.state, 'PARKED');
  assert.equal(sendManualVideo(store, 3), false); assert.equal(sendManualVideo(store, 1), false);
  assert.equal(sendNextManualVideo(store), 2); assert.equal(sendNextManualVideo(store), null);
});
