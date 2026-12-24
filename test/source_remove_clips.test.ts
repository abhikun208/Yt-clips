import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { discardSourceClips, stopSourceWork, sweepRemovedSourceClips } from '../src/sources/removal.ts';
import { testConfig } from './helpers.ts';

test('phone: removing a source with "clips bhi hatao" deletes its never-uploaded clips + files, keeps uploaded ones and other sources', () => {
  const cfg = testConfig(); const store = new Store(cfg.dbPath); mkdirSync(cfg.dirs.editedShorts, { recursive: true });
  const mk = (n: string) => { const p = join(cfg.dirs.editedShorts, n); writeFileSync(p, 'x'); return p; };
  for (const sid of [1, 2]) { store.exec(`INSERT INTO sources(id,kind,uri,title,authorized,status) VALUES(?,'youtube','u'||?,'s',1,'active')`, sid, sid);
    store.exec(`INSERT INTO videos(id,source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES(?,?,'/p','fp'||?,1,100,1920,1080,30,1,'DONE')`, sid, sid, sid); }
  const mkClip = (id: number, vid: number, f: string) => { store.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,category,fingerprint) VALUES(?,?,0,30,1,'general','f'||?)`, id, vid, id); store.exec(`INSERT INTO clips(id,candidate_id,output_id,edited_path) VALUES(?,?,'o'||?,?)`, id, id, id, f); };
  const a = mk('a.mp4'), b = mk('b.mp4'), c = mk('c.mp4'), d = mk('d.mp4');
  mkClip(1, 1, a); mkClip(2, 1, b); mkClip(3, 1, c); mkClip(4, 2, d);
  store.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key) VALUES(1,'youtube_shorts','SCHEDULED_OR_APPROVED','k1'),(3,'youtube_shorts','PUBLISHED','k3')`);
  store.exec(`UPDATE uploads SET remote_id='abc' WHERE clip_id=3`);
  stopSourceWork(store, 1);
  const r = discardSourceClips(store, 1, [cfg.dataDir]);
  assert.deepEqual([r.clips, r.kept], [2, 1]);
  assert.ok(!existsSync(a) && !existsSync(b)); assert.ok(existsSync(c) && existsSync(d));
  assert.equal(store.get('SELECT 1 FROM clips WHERE id=1'), undefined); assert.ok(store.get('SELECT 1 FROM clips WHERE id=3')); assert.ok(store.get('SELECT 1 FROM clips WHERE id=4'));
  assert.equal(store.get('SELECT 1 FROM uploads WHERE clip_id=1'), undefined); assert.ok(store.get('SELECT 1 FROM uploads WHERE clip_id=3'));
});

test('sweepRemovedSourceClips: clips of EARLIER-removed sources are swept in one go; active sources untouched', () => {
  const cfg = testConfig(); const store = new Store(cfg.dbPath); mkdirSync(cfg.dirs.editedShorts, { recursive: true });
  const a = join(cfg.dirs.editedShorts, 'r.mp4'), b = join(cfg.dirs.editedShorts, 'k.mp4'); writeFileSync(a, 'x'); writeFileSync(b, 'x');
  for (const [sid, st] of [[1, 'removed'], [2, 'active']] as const) { store.exec(`INSERT INTO sources(id,kind,uri,title,authorized,status) VALUES(?,'youtube','u'||?,'s',1,?)`, sid, sid, st);
    store.exec(`INSERT INTO videos(id,source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES(?,?,'/p','fp'||?,1,100,1920,1080,30,1,'DONE')`, sid, sid, sid);
    store.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,category,fingerprint) VALUES(?,?,0,30,1,'general','f'||?)`, sid, sid, sid);
    store.exec(`INSERT INTO clips(id,candidate_id,output_id,edited_path) VALUES(?,?,'o'||?,?)`, sid, sid, sid, sid === 1 ? a : b); }
  const r = sweepRemovedSourceClips(store, [cfg.dataDir]); assert.equal(r.sources, 1); assert.equal(r.clips, 1);
  assert.ok(!existsSync(a)); assert.ok(existsSync(b));
});
