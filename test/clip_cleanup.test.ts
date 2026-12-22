import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { cleanupPublishedClips } from '../src/storage/sourcecleanup.ts';
import { testConfig } from './helpers.ts';

test('published clip files are deleted after grace; unpublished, outside-folder and source files survive; dry-run deletes nothing', () => {
  const cfg = testConfig(); const d = cfg.dataDir; const store = new Store(cfg.dbPath);
  for (const k of ['rawClips', 'editedShorts', 'sources'] as const) mkdirSync(cfg.dirs[k], { recursive: true });
  const mk = (dir: string, n: string) => { const p = join(dir, n); writeFileSync(p, 'x'.repeat(1000)); return p; };
  const src = mk(cfg.dirs.sources, 'src.mp4'); const outside = mk(d, 'outside.mp4');
  store.exec(`INSERT INTO sources(kind,uri,title,authorized,status) VALUES('youtube','/s','s',1,'done')`); store.exec(`INSERT INTO videos(id,source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES(1,1,?,'fp',1,100,1920,1080,30,1,'DONE')`, src);
  store.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,category,fingerprint) VALUES(1,1,0,30,0.9,'general','f1'),(2,1,40,70,0.9,'general','f2'),(3,1,80,110,0.9,'general','f3')`);
  const a = mk(cfg.dirs.editedShorts, 'a.mp4'), b = mk(cfg.dirs.editedShorts, 'b.mp4'), c = mk(cfg.dirs.editedShorts, 'c.mp4');
  store.exec(`INSERT INTO clips(id,candidate_id,output_id,edited_path) VALUES(1,1,'o1',?),(2,2,'o2',?),(3,3,'o3',?)`, a, b, outside);
  store.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key,updated_at) VALUES(1,'youtube_shorts','PUBLISHED','k1','2026-01-01 00:00:00'),(2,'youtube_shorts','READY_FOR_QC','k2','2026-01-01 00:00:00'),(3,'youtube_shorts','PUBLISHED','k3','2026-01-01 00:00:00')`);
  // a clip of a MANUAL (local) source is never auto-deleted
  store.exec(`INSERT INTO sources(id,kind,uri,title,authorized,status) VALUES(2,'local','/m','m',1,'done')`);
  store.exec(`INSERT INTO videos(id,source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES(2,2,?,'fp2',1,100,1920,1080,30,1,'DONE')`, src);
  store.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,category,fingerprint) VALUES(4,2,0,30,0.9,'general','f4')`);
  store.exec(`INSERT INTO clips(id,candidate_id,output_id,edited_path) VALUES(4,4,'o4',?)`, c);
  store.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key,updated_at) VALUES(4,'youtube_shorts','PUBLISHED','k4','2026-01-01 00:00:00')`);
  const dry = cleanupPublishedClips(store, cfg, { dryRun: true }); assert.equal(dry.deleted, 1); assert.ok(existsSync(a));
  const r = cleanupPublishedClips(store, cfg); assert.equal(r.deleted, 1);
  assert.ok(!existsSync(a)); assert.ok(existsSync(b)); assert.ok(existsSync(outside)); assert.ok(existsSync(c), 'manual-lane clip survives'); assert.ok(existsSync(src));
  const fresh = cleanupPublishedClips(store, cfg, { now: Date.parse('2026-01-01T01:00:00Z') }); assert.equal(fresh.deleted, 0);
});
