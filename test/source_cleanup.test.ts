import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { cleanupPublishedSources } from '../src/storage/sourcecleanup.ts';
import { testConfig, tmpDir } from './helpers.ts';

test('opt-in source cleanup: deletes only our copy when ALL clips are published; keeps otherwise; never touches files outside source_videos', () => {
  const cfg = testConfig(); const s = new Store(':memory:'); mkdirSync(cfg.dirs.sources, { recursive: true });
  const a = join(cfg.dirs.sources, 'a.mp4'), b = join(cfg.dirs.sources, 'b.mp4'), outside = join(tmpDir(), 'o.mp4'); for (const f of [a, b, outside]) writeFileSync(f, 'x');
  s.exec(`INSERT INTO videos(id,path,fingerprint,state) VALUES (1,?,'1','ANALYZED'),(2,?,'2','ANALYZED'),(3,?,'3','ANALYZED')`, a, b, outside);
  for (const i of [1, 2, 3]) { s.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,fingerprint) VALUES (?,?,0,5,.5,?)`, i, i, 'c' + i); s.exec(`INSERT INTO clips(id,candidate_id,output_id) VALUES (?,?,?)`, i, i, 'o' + i); }
  s.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key) VALUES (1,'youtube','PUBLISHED','k1'),(2,'youtube','QC_PASSED','k2'),(3,'youtube','PUBLISHED','k3')`);
  const r = cleanupPublishedSources(s, cfg); assert.equal(r.deleted, 1);
  assert.equal(existsSync(a), false); assert.equal(existsSync(b), true); assert.equal(existsSync(outside), true);
  assert.equal(s.get<{ n: number }>('SELECT count(*) n FROM clips')!.n, 3);
});
