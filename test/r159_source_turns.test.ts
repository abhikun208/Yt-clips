import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, enqueue, claim, completeJob } from '../src/db.ts';

test('two sources take turns in analysis (A,B,A,B) - not all of A first', () => {
  const s = new Store(':memory:');
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'youtube_video','a'),(2,'youtube_video','b')`);
  const dur = [10, 20, 30, 40, 50, 60]; // source 1 has the SHORT videos: old order = 1,1,1 then 2,2,2
  const sid = [1, 1, 1, 2, 2, 2];
  for (let i = 0; i < 6; i++) { s.exec(`INSERT INTO videos(id, source_id, path, fingerprint, duration) VALUES (?,?,?,?,?)`, i + 1, sid[i], `/v${i}`, `f${i}`, dur[i]); enqueue(s, 'analyze', `analyze:${i + 1}`); }
  const order: number[] = [];
  for (let i = 0; i < 6; i++) { const j = claim(s)!; const vid = Number(j.key.split(':')[1]); order.push(sid[vid - 1]!); completeJob(s, j.id); }
  assert.deepEqual(order.slice(0, 4), [1, 2, 1, 2], `got ${order.join(',')}`);
});
