import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { checkVideoLink, ingestFromLink } from '../src/sources/linkvideo.ts';
import { makeFixture, testConfig } from './helpers.ts';

test('link check: one video ok; channel/playlist/local/garbage refused', () => {
  assert.equal(checkVideoLink('https://www.instagram.com/reel/DhOcX4IO05m/').ok, true);
  assert.equal(checkVideoLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ').ok, true);
  for (const bad of ['', 'abc', 'ftp://x/y', 'http://127.0.0.1/a', 'https://www.youtube.com/@somechannel']) assert.equal(checkVideoLink(bad).ok, false, bad);
});
test('ingestFromLink downloads (injected) and ingests as a manual video; rights required', async () => {
  const cfg = testConfig(); const st = new Store(cfg.dbPath); const fx = join(cfg.dirs.tmp, 'fx.mp4'); await import('node:fs').then((f) => f.mkdirSync(cfg.dirs.tmp, { recursive: true })); await makeFixture(fx, 6);
  await assert.rejects(ingestFromLink(st, cfg, 'https://x.com/a/status/1', { authorized: false, download: async () => fx }), /rights/);
  const r = await ingestFromLink(st, cfg, 'https://x.com/a/status/1', { authorized: true, download: async (_u, d) => { const f = join(cfg.dirs.tmp, 'dl.mp4'); copyFileSync(fx, f); return f; } });
  assert.ok(r.videoId > 0); assert.ok(st.get('SELECT 1 FROM videos WHERE id=?', r.videoId));
});
