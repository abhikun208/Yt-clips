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
