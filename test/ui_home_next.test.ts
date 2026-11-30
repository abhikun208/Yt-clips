import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/server/app.ts';
import { tmpDir } from './helpers.ts';

function loadPw(): { chromium: { launch(): Promise<any> } } | null {
  for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { return createRequire(import.meta.url)(p); } catch { /* next */ } }
  return null;
}
const pw = loadPw();
const T = 'test-token-0123456789'; const h = { authorization: `Bearer ${T}`, 'content-type': 'application/json' };

test('API: /api/pauses + /api/next-uploads return real (empty) state, clear validates input', async () => {
  const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  try {
    const p = await (await fetch(base + '/api/pauses', { headers: h })).json() as { pauses: unknown[] }; assert.deepEqual(p.pauses, []);
    const n = await (await fetch(base + '/api/next-uploads', { headers: h })).json() as { next: unknown[]; total: number; days: object }; assert.equal(n.total, 0); assert.deepEqual(n.next, []);
    assert.equal((await fetch(base + '/api/pauses/clear', { method: 'POST', headers: h, body: '{}' })).status, 400);
    assert.equal((await fetch(base + '/api/pauses/clear', { method: 'POST', headers: h, body: JSON.stringify({ channelId: 1, platform: 'youtube_shorts' }) })).status, 200);
  } finally { await app.stop?.(); }
});

test('UI: Home shows the Publishing-next card without page errors or horizontal overflow at 360/390/412/1280', { skip: pw ? false : 'playwright not installed', timeout: 120_000 }, async () => {
  const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  const browser = await pw!.chromium.launch(); const errors: string[] = [];
  try {
    for (const w of [360, 390, 412, 1280]) {
      const ctx = await browser.newContext({ extraHTTPHeaders: { authorization: `Bearer ${T}` }, viewport: { width: w, height: 800 } }); const page = await ctx.newPage(); page.on('pageerror', (e: Error) => errors.push(e.message));
      await page.goto(base + '/'); await page.waitForFunction(() => /scheduled nahi|Load nahi/.test(document.querySelector('#nextlist')?.textContent ?? ''), null, { timeout: 15000 });
      assert.match(await page.textContent('#nextlist'), /Abhi koi clip scheduled nahi/);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert.ok(over <= 1, `horizontal overflow ${over}px at ${w}`);
      await ctx.close();
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.stop?.(); }
});

import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { createChannel, scheduleFor } from '../src/channels.ts';
import { planFromStore } from '../src/schedule/analytics.ts';
import { setUploadLimitPause } from '../src/publish/pause.ts';
test('API: ready-but-held clips show "Queued for <slot>" per account (projected after the pause), other account unaffected, no NULL slots', async () => {
  const dataDir = tmpDir(); const cfg = loadConfig(process.cwd(), { dataDir }); const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir, autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  try {
    const s = new Store(cfg.dbPath); const a = createChannel(s, { name: 'Alpha', config: { platforms: ['youtube_shorts'] } }, () => true); const b = createChannel(s, { name: 'Beta', config: { platforms: ['youtube_shorts'] } }, () => true);
    s.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`); s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
    let n = 0; for (const ch of [a, a, b]) { n++; s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass) VALUES (?,1,?,1)`, n, `o${n}`); s.exec(`INSERT INTO uploads(clip_id, platform, state, channel_id, idempotency_key, visibility) VALUES (?,?,?,?,?,'private')`, n, 'youtube_shorts', 'QC_PASSED', ch.id, `k${n}`); }
    const p = setUploadLimitPause(s, cfg, a, 'youtube_shorts', 'uploadLimitExceeded');
    const j = await (await fetch(base + '/api/next-uploads', { headers: h })).json() as { waiting: { channel: string; count: number; paused: boolean; nextSlot: string | null }[] };
    const wa = j.waiting.find((w) => w.channel === 'Alpha')!, wb = j.waiting.find((w) => w.channel === 'Beta')!;
    assert.equal(wa.count, 2); assert.equal(wa.paused, true); assert.ok(wa.nextSlot && new Date(wa.nextSlot).getTime() >= p.until, 'Alpha slot is after its resume time');
    assert.equal(wb.count, 1); assert.equal(wb.paused, false); const exp = planFromStore(s, { n: 1, tz: cfg.timezone, cfg: scheduleFor(cfg, b, 'youtube_shorts'), from: new Date(), platform: 'youtube_shorts', channelId: b.id }).slots[0]!;
    assert.ok(Math.abs(new Date(wb.nextSlot!).getTime() - new Date(exp.at).getTime()) <= 90 * 60_000, 'Beta gets the same slot window it would get with no pause anywhere (jitter only)');
  } finally { await app.stop(); }
});
