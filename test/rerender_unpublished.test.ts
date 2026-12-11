import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { testConfig } from './helpers.ts';
import { rerenderUnpublished } from '../src/ops/rerenderall.ts';

test('rerender-unpublished: only unpublished latest variants, never published ones, dry-run queues nothing, no double queue', () => {
  const cfg = testConfig(); const s = new Store(cfg.dbPath);
  s.exec(`INSERT INTO sources(id,kind,uri,title) VALUES(1,'youtube_channel','u','S')`); s.exec(`INSERT INTO videos(id,source_id,path,fingerprint,duration,state) VALUES(1,1,'/x.mp4','fp1',100,'DONE')`);
  for (const i of [1, 2, 3]) { s.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,fingerprint) VALUES(?,1,0,10,.9,?)`, i, `f${i}`); s.exec(`INSERT INTO clips(id,candidate_id,output_id,state,variant) VALUES(?,?,?,'QC_PASSED',1)`, i, i, `o${i}`); }
  s.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key) VALUES(2,'youtube_shorts','PUBLISHED','k2')`);
  const dry = rerenderUnpublished(s, { dry: true }); assert.deepEqual(dry.picked.sort(), [1, 3]); assert.equal(s.get<{ n: number }>(`SELECT COUNT(*) n FROM jobs WHERE kind='rerender'`)!.n, 0);
  const r = rerenderUnpublished(s, { limit: 10 }); assert.deepEqual(r.picked.sort(), [1, 3]); assert.equal(s.get<{ n: number }>(`SELECT COUNT(*) n FROM jobs WHERE kind='rerender'`)!.n, 2);
  const again = rerenderUnpublished(s); assert.equal(again.picked.length, 0); assert.equal(again.skipped.length, 2);
  s.close();
});
