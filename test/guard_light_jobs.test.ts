import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, enqueue } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { work } from '../src/pipeline.ts';
import { tmpDir } from './helpers.ts';

test('CPU overload blocks heavy jobs but LIGHT metadata jobs still run (no more "92 clips, 0 titles, 0 uploads" under load)', async () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const st = new Store(cfg.dbPath);
  enqueue(st, 'meta', 'meta:999'); // clip does not exist -> handler returns at once = done
  enqueue(st, 'analyze', 'analyze:999');
  const overloaded = () => ({ memFreeMB: 4000, memTotalMB: 8000, load1: 40, cpus: 4, rssMB: 50, diskFreeMB: 50_000 });
  const r = await work(st, cfg, { maxJobs: 5, sample: overloaded as never });
  assert.equal(r.done, 1, 'the meta job ran'); assert.equal(r.failed, 0);
  assert.equal(st.get<{ state: string }>(`SELECT state FROM jobs WHERE key='meta:999'`)!.state, 'DONE');
  assert.equal(st.get<{ state: string }>(`SELECT state FROM jobs WHERE key='analyze:999'`)!.state, 'PENDING', 'heavy job stays queued, nothing lost');
});
