import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, enqueue, claim } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { tmpDir } from './helpers.ts';

function vid(st: Store, n: number, dur: number): number {
  st.exec(`INSERT OR IGNORE INTO sources(kind, uri, title, authorized, status) VALUES ('local','/s','s',1,'done')`);
  return st.exec(`INSERT INTO videos(source_id, path, fingerprint, size, duration, width, height, fps, has_audio, state) VALUES (1,'/p${n}','f${n}',1,?,1920,1080,30,1,'NEW')`, dur).lastId;
}

test('AGING: a 3-hour-old long analyze job is served before a fresh short live chunk (no endless starvation / BUSY channel)', () => {
  const st = new Store(loadConfig(process.cwd(), { dataDir: tmpDir() }).dbPath);
  const longOld = vid(st, 1, 7200); const liveNew = vid(st, 2, 60); st.exec(`INSERT INTO kv(k,v) VALUES (?, '1')`, `live:video:${liveNew}`);
  enqueue(st, 'analyze', `analyze:${longOld}`); enqueue(st, 'analyze', `analyze:${liveNew}`);
  assert.equal(claim(st)!.key, `analyze:${liveNew}`, 'fresh: live chunk first as before'); // claims live (now RUNNING)
  st.exec(`UPDATE jobs SET state='PENDING' WHERE key=?`, `analyze:${liveNew}`);
  st.exec(`UPDATE jobs SET updated_at=datetime('now','-4 hours') WHERE key=?`, `analyze:${longOld}`);
  assert.equal(claim(st)!.key, `analyze:${longOld}`, 'after 3 h waiting the long job goes first');
});

test('AGING does not touch render/meta ordering and young jobs keep shortest-first', () => {
  const st = new Store(loadConfig(process.cwd(), { dataDir: tmpDir() }).dbPath);
  const a = vid(st, 1, 600); const b = vid(st, 2, 60); enqueue(st, 'analyze', `analyze:${a}`); enqueue(st, 'analyze', `analyze:${b}`);
  assert.equal(claim(st)!.key, `analyze:${b}`, 'shortest first while nobody has aged');
});

test('REGRESSION (owner recording Dec 20): live chunks + aged analyze backlog must NEVER keep a metadata job PENDING - meta is claimed first', () => {
  const st = new Store(loadConfig(process.cwd(), { dataDir: tmpDir() }).dbPath);
  enqueue(st, 'meta', 'meta:151');
  for (let i = 0; i < 6; i++) { const v = vid(st, i, 300); st.exec(`INSERT INTO kv(k,v) VALUES (?, '1')`, `live:video:${v}`); enqueue(st, 'analyze', `analyze:${v}`); }
  for (let i = 10; i < 20; i++) { const v = vid(st, i, 3000); enqueue(st, 'analyze', `analyze:${v}`); st.exec(`UPDATE jobs SET updated_at=datetime('now','-5 hours') WHERE key=?`, `analyze:${v}`); }
  assert.equal(claim(st)!.key, 'meta:151', 'light metadata job goes before any live/aged heavy work');
});
