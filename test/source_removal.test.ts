import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, enqueue, claim } from '../src/db.ts';
import { stopSourceWork, sourceIsRemoved } from '../src/sources/removal.ts';

test('removing a source stops ALL its work: routes off, queued jobs cancelled, candidates parked; other sources untouched; manual video is claimed first', () => {
  const s = new Store(':memory:');
  s.exec(`INSERT INTO sources(id,kind,uri,title) VALUES (1,'youtube_channel','u1','A'),(2,'youtube_channel','u2','B'),(3,'local','/m.mp4','manual')`);
  s.exec(`INSERT INTO videos(id,source_id,path,fingerprint,duration,state) VALUES (1,1,'/a','fa',100,'NEW'),(2,2,'/b','fb',100,'NEW'),(3,3,'/m','fm',900,'NEW')`);
  s.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,fingerprint,status) VALUES (1,1,0,10,.5,'c1','candidate'),(2,2,0,10,.5,'c2','candidate')`);
  for (const k of [['analyze','analyze:1'],['render','render:1'],['analyze','analyze:2'],['render','render:2']]) enqueue(s, k[0] as 'analyze', k[1]!);
  const before = s.get<{ n: number }>(`SELECT count(*) n FROM jobs WHERE state='PENDING'`)!.n; assert.equal(before, 4);
  const r = stopSourceWork(s, 1);
  assert.equal(r.jobs, 2); assert.equal(sourceIsRemoved(s, 1), true); assert.equal(sourceIsRemoved(s, 2), false);
  assert.equal(s.get<{ status: string }>('SELECT status FROM candidates WHERE id=1')!.status, 'parked');
  assert.equal(s.get<{ status: string }>('SELECT status FROM candidates WHERE id=2')!.status, 'candidate');
  assert.equal(s.get<{ state: string }>('SELECT state FROM videos WHERE id=1')!.state, 'PARKED');
  assert.equal(s.get<{ n: number }>(`SELECT count(*) n FROM jobs WHERE state='PENDING'`)!.n, 2);
  // manual (local) video: its analyze job is claimed before the auto-downloaded backlog even though the video is much longer
  enqueue(s, 'analyze', 'analyze:3'); const j = claim(s); assert.equal(j?.key, 'analyze:3');
});
