import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sttTimeoutMs } from '../src/analysis/localStt.ts';
test('local STT run is hard-capped (default 2h, env override, floor 10 min)', () => {
  assert.equal(sttTimeoutMs({}), 120 * 60_000);
  assert.equal(sttTimeoutMs({ STT_LOCAL_TIMEOUT_MIN: '30' }), 30 * 60_000);
  assert.equal(sttTimeoutMs({ STT_LOCAL_TIMEOUT_MIN: '1' }), 10 * 60_000);
  assert.equal(sttTimeoutMs({ STT_LOCAL_TIMEOUT_MIN: 'abc' }), 120 * 60_000);
});

import { Store } from '../src/db.ts';
import { testConfig } from './helpers.ts';
import { bootstrap, refreshYtdlp } from '../src/ops/bootstrap.ts';
test('Windows: bootstrap/yt-dlp refresh never try to spawn `sh` (clear instruction instead)', async () => {
  const cfg = testConfig(); const store = new Store(cfg.dbPath); let spawned = 0;
  const r = await bootstrap(store, { ...cfg, rootDir: cfg.rootDir } as never, { platform: 'win32', env: {}, spawnSetup: () => { spawned++; } });
  if (r.missing.length) { assert.equal(r.started, false); assert.match(r.reason ?? '', /Windows/); }
  const y = await refreshYtdlp(store, cfg, { platform: 'win32', env: {} }); assert.equal(y.started, false); assert.match(y.reason ?? '', /Windows/);
  assert.equal(spawned, 0);
});
