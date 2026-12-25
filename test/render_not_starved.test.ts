import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, enqueue, claim, completeJob } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { tmpDir } from './helpers.ts';

test('REGRESSION (owner recording Dec 25: Edit 378 queued, Clips ready 0): aged analyze backlog must not starve every render', () => {
  const st = new Store(loadConfig(process.cwd(), { dataDir: tmpDir() }).dbPath);
  st.exec(`INSERT INTO sources(kind, uri, title, authorized, status) VALUES ('youtube','u','s',1,'active')`);
  const mk = (n: number): number => st.exec(`INSERT INTO videos(source_id, path, fingerprint, size, duration, width, height, fps, has_audio, state) VALUES (1,'/p${n}','f${n}',1,900,1920,1080,30,1,'ANALYZED')`, ).lastId;
  for (let i = 0; i < 6; i++) { const v = mk(i); enqueue(st, 'analyze', `analyze:${v}`); st.exec(`UPDATE jobs SET updated_at=datetime('now','-5 hours') WHERE key=?`, `analyze:${v}`); }
  const v = mk(50); const c = st.exec(`INSERT INTO candidates(video_id, start_sec, end_sec, score, transcript, fingerprint) VALUES (?,0,30,0.9,'x','fp1')`, v).lastId; enqueue(st, 'render', `render:${c}`);
  const order: string[] = [];
  for (let i = 0; i < 4; i++) { const j = claim(st)!; order.push(j.kind); completeJob(st, j.id); }
  assert.ok(order.slice(0, 2).includes('render'), `render must get a turn within 2 heavy jobs, got ${order.join(',')}`);
});

test('render backlog is capped: seedJobs queues only the best candidates up to renderBacklogMax', async () => {
  const { seedJobs } = await import('../src/pipeline.ts');
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); cfg.resources.renderBacklogMax = 5;
  const st = new Store(cfg.dbPath);
  st.exec(`INSERT INTO sources(kind, uri, title, authorized, status) VALUES ('youtube','u','s',1,'active')`);
  const v = st.exec(`INSERT INTO videos(source_id, path, fingerprint, size, duration, width, height, fps, has_audio, state) VALUES (1,'/p','f',1,900,1920,1080,30,1,'ANALYZED')`).lastId;
  for (let i = 0; i < 20; i++) st.exec(`INSERT INTO candidates(video_id, start_sec, end_sec, score, transcript, fingerprint) VALUES (?,?,?,?,'x',?)`, v, i * 40, i * 40 + 30, 0.5 + i / 100, `fp${i}`);
  seedJobs(st, cfg);
  assert.equal(st.get<{ n: number }>(`SELECT COUNT(*) n FROM jobs WHERE kind='render'`)!.n, 5);
  assert.ok(st.get(`SELECT 1 FROM jobs WHERE key=? `, `render:${st.get<{ id: number }>('SELECT id FROM candidates ORDER BY score DESC LIMIT 1')!.id}`), 'best candidate is queued');
  seedJobs(st, cfg); assert.equal(st.get<{ n: number }>(`SELECT COUNT(*) n FROM jobs WHERE kind='render'`)!.n, 5, 'second tick adds nothing while backlog is full');
});
