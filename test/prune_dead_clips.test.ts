import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { cleanupPublishedClips, pruneDeadClips } from '../src/storage/sourcecleanup.ts';
import { testConfig } from './helpers.ts';


test('pruneDeadClips: OFF by default; only never-uploaded dead clips older than N days; live/uploaded/manual/outside kept; dry-run safe', () => {
  const cfg = testConfig(); const store = new Store(cfg.dbPath);
  for (const k of ['rawClips', 'editedShorts', 'sources'] as const) mkdirSync(cfg.dirs[k], { recursive: true });
  const mk = (dir: string, n: string) => { const p = join(dir, n); writeFileSync(p, 'x'.repeat(1000)); return p; };
  const src = mk(cfg.dirs.sources, 'src.mp4');
  store.exec(`INSERT INTO sources(kind,uri,title,authorized,status) VALUES('youtube','/s','s',1,'done')`); store.exec(`INSERT INTO videos(id,source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES(1,1,?,'fp',1,100,1920,1080,30,1,'DONE')`, src);
  store.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,category,fingerprint) VALUES(1,1,0,30,0.9,'general','f1'),(2,1,40,70,0.9,'general','f2'),(3,1,80,110,0.9,'general','f3')`);
  const a = mk(cfg.dirs.editedShorts, 'a.mp4'), b = mk(cfg.dirs.editedShorts, 'b.mp4'), c = mk(cfg.dirs.editedShorts, 'c.mp4');
  store.exec(`INSERT INTO clips(id,candidate_id,output_id,edited_path) VALUES(1,1,'o1',?),(2,2,'o2',?),(3,3,'o3',?)`, a, b, c);
  store.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key,updated_at,remote_id) VALUES(1,'youtube_shorts','CANCELLED','k1','2026-01-01 00:00:00',NULL),(2,'youtube_shorts','CANCELLED','k2','2026-01-01 00:00:00','vid123'),(3,'youtube_shorts','UPLOAD_PENDING','k3','2026-01-01 00:00:00',NULL)`);
  assert.equal(pruneDeadClips(store, cfg).deleted, 0, 'off by default'); assert.ok(existsSync(a));
  assert.equal(pruneDeadClips(store, cfg, { days: 7, dryRun: true }).deleted, 1); assert.ok(existsSync(a));
  assert.equal(pruneDeadClips(store, cfg, { days: 7, now: Date.parse('2026-01-02T00:00:00Z') }).deleted, 0, 'too young');
  const r = pruneDeadClips(store, cfg, { days: 7 }); assert.equal(r.deleted, 1);
  assert.ok(!existsSync(a)); assert.ok(existsSync(b), 'has remote id'); assert.ok(existsSync(c), 'live upload'); assert.ok(existsSync(src));
});
