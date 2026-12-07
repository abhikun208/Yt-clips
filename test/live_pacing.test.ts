import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { testConfig } from './helpers.ts';
import { liveTick, type LiveDeps } from '../src/watcher/live-monitor.ts';

test('live pacing: failing probes back off, many Live sources probe at most 2 at a time, offline streak slows polling', async () => {
  const cfg = testConfig(); const store = new Store(cfg.dbPath);
  for (let i = 0; i < 5; i++) store.exec(`INSERT INTO sources(kind, uri, title, authorized, status, meta_json) VALUES ('youtube_channel',?,?,1,'active',?)`, `https://www.youtube.com/@pace${i}/videos`, 'p' + i, JSON.stringify({ watchLive: true }));
  let t = 4e12, running = 0, maxRunning = 0, probes = 0; let mode: 'error' | 'offline' = 'error';
  const deps: LiveDeps = { now: () => t, probe: async () => { probes++; running++; maxRunning = Math.max(maxRunning, running); await new Promise((r) => setTimeout(r, 15)); running--; return mode === 'error' ? { live: false, reason: 'boom', error: true } : { live: false, reason: 'off' }; }, record: async () => ({ ok: false, reason: 'x' }), ingest: async () => 1 };
  await liveTick(store, cfg, deps, { awaitCaptures: true }); assert.equal(probes, 5); assert.ok(maxRunning <= 2, 'max parallel probes ' + maxRunning);
  t += 31_000; await liveTick(store, cfg, deps); assert.equal(probes, 5, 'after 1 error the next probe waits 2x (60 s), not 30 s');
  t += 31_000; await liveTick(store, cfg, deps); assert.equal(probes, 10, 'after the backoff it probes again');
  // errors recover -> offline streak: after 10 offline checks the interval is 4x
  mode = 'offline'; for (let i = 0; i < 40; i++) { t += 125_000; await liveTick(store, cfg, deps); }
  const before = probes; t += 31_000; await liveTick(store, cfg, deps); assert.equal(probes, before, 'long-offline source is not probed every 30 s');
});
