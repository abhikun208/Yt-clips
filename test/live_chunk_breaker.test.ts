import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, enqueue, claim } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { work, queuePaused, resetBreaker } from '../src/pipeline.ts';
import { override } from '../src/analysis/review.ts';
import { tmpDir } from './helpers.ts';

const cfg = () => loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { resources: { renderConcurrency: 1, jobMaxAttempts: 5 } } });
function liveVideoWithGoneChunk(s: Store, n: number): { vid: number; cands: number[] } {
  s.exec(`INSERT INTO videos(source_id, path, fingerprint, state) VALUES (NULL, '/nonexistent/live_chunk.mp4', 'fp-live-${n}', 'ANALYZED')`);
  const vid = s.get<{ id: number }>(`SELECT id FROM videos WHERE fingerprint=?`, `fp-live-${n}`)!.id;
  s.exec(`INSERT INTO kv(k,v) VALUES (?,?)`, `live:video:${vid}`, '1'); s.exec(`INSERT INTO kv(k,v) VALUES (?,?)`, `live:discarded:${vid}`, 'extracted@2026-12-17T11:23:00Z');
  const cands: number[] = [];
  for (let i = 0; i < 5; i++) { s.exec(`INSERT INTO candidates(video_id,start_sec,end_sec,score,category,reason,fingerprint,status) VALUES (?,?,?,?,?,?,?, 'candidate')`, vid, i * 30, i * 30 + 20, 0.5, 'x', 'r', `cf-${n}-${i}`); cands.push(s.get<{ id: number }>(`SELECT id FROM candidates WHERE fingerprint=?`, `cf-${n}-${i}`)!.id); }
  return { vid, cands };
}

test('renders of a removed live chunk are dead-lettered at once and do NOT trip the queue circuit breaker', async () => {
  resetBreaker(); const s = new Store(':memory:'); const { cands } = liveVideoWithGoneChunk(s, 1);
  for (const c of cands) enqueue(s, 'render', `render:${c}`);
  const r = await work(s, cfg(), { maxJobs: 10 });
  assert.equal(r.dead, 5, 'every one is permanent: dead at attempt 1, not retried');
  assert.equal(queuePaused(s), false, 'the breaker stays closed - other jobs keep running');
  const j = s.get<{ state: string; attempts: number; last_error: string }>(`SELECT state, attempts, last_error FROM jobs WHERE key=?`, `render:${cands[0]}`)!;
  assert.equal(j.state, 'DEAD'); assert.equal(j.attempts, 1); assert.match(j.last_error, /live chunk missing.*retention ne hataya/);
});

test('while the breaker is open only meta jobs are claimable', () => {
  const s = new Store(':memory:'); enqueue(s, 'render', 'render:1'); enqueue(s, 'meta', 'meta:7');
  const j = claim(s, undefined, undefined, ['meta']); assert.equal(j?.kind, 'meta');
  assert.equal(claim(s, undefined, undefined, ['meta']), undefined, 'no render is handed out in meta-only mode');
  assert.equal(claim(s)?.kind, 'render');
});

test('promote of a moment whose live chunk is gone is refused with a clear reason (no doomed render queued)', () => {
  const s = new Store(':memory:'); const { vid } = liveVideoWithGoneChunk(s, 2);
  s.exec(`INSERT INTO candidate_rejects(video_id,start_sec,end_sec,score,reason,fingerprint,decision) VALUES (?,?,?,?,?,?, 'rejected')`, vid, 5, 25, 0.3, 'low score', 'rej-2');
  const id = s.get<{ id: number }>(`SELECT id FROM candidate_rejects WHERE fingerprint='rej-2'`)!.id;
  const r = override(s, { action: 'promote', rejectId: id });
  assert.equal(r.ok, false); assert.match((r as { error: string }).error, /retention se hat chuki/);
  assert.equal(s.get(`SELECT 1 FROM jobs WHERE kind='render'`), undefined);
});

test('promote of a moment that overlaps an already kept highlight is refused as a duplicate', async () => {
  const { writeFileSync } = await import('node:fs'); const { join } = await import('node:path');
  const s = new Store(':memory:'); const d = tmpDir(); const f = join(d, 'v.mp4'); writeFileSync(f, 'x');
  s.exec(`INSERT INTO videos(source_id, path, fingerprint, state) VALUES (NULL, ?, 'fp-dup', 'ANALYZED')`, f); const vid = s.get<{ id: number }>(`SELECT id FROM videos WHERE fingerprint='fp-dup'`)!.id;
  s.exec(`INSERT INTO candidates(video_id,start_sec,end_sec,score,category,reason,fingerprint,status) VALUES (?,100,120,0.8,'x','r','kept','candidate')`, vid);
  s.exec(`INSERT INTO candidate_rejects(video_id,start_sec,end_sec,score,reason,fingerprint,decision) VALUES (?,105,125,0.3,'low','rej-dup','rejected')`, vid);
  const id = s.get<{ id: number }>(`SELECT id FROM candidate_rejects WHERE fingerprint='rej-dup'`)!.id;
  const r = override(s, { action: 'promote', rejectId: id }); assert.equal(r.ok, false); assert.match((r as { error: string }).error, /overlap/);
  s.exec(`INSERT INTO candidate_rejects(video_id,start_sec,end_sec,score,reason,fingerprint,decision) VALUES (?,300,320,0.3,'low','rej-far','rejected')`, vid);
  const far = s.get<{ id: number }>(`SELECT id FROM candidate_rejects WHERE fingerprint='rej-far'`)!.id;
  assert.equal(override(s, { action: 'promote', rejectId: far }).ok, true, 'a different moment still promotes');
});
