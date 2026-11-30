import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/server/app.ts';
import { tmpDir } from './helpers.ts';

function loadPw(): { chromium: { launch(): Promise<any> } } | null { for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { return createRequire(import.meta.url)(p); } catch { /* next */ } } return null; }
const pw = loadPw(); const T = 'test-token-0123456789';

test('Accounts tab is split into Channels | Logins: right content in each pane, one copy of every control, no overflow at 360/390/412/820/1280, no page errors', { skip: pw ? false : 'playwright not installed', timeout: 180_000 }, async () => {
  const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  const browser = await pw!.chromium.launch(); const errors: string[] = [];
  try {
    for (const w of [360, 390, 412, 820, 1280]) {
      const ctx = await browser.newContext({ extraHTTPHeaders: { authorization: `Bearer ${T}` }, viewport: { width: w, height: 800 } }); const page = await ctx.newPage(); page.on('pageerror', (e: Error) => errors.push(e.message));
      await page.goto(base + '/'); await page.click('nav button[data-tab="accounts"]'); await page.waitForSelector('#chlist .card', { timeout: 15000 });
      const vis = (sel: string) => page.evaluate((s: string) => { const e = document.querySelector(s) as HTMLElement | null; return !!e && e.offsetParent !== null; }, sel);
      assert.ok(await vis('#chlist'), 'channels pane shows channel cards'); assert.equal(await vis('#acccard'), false, 'login controls hidden on Channels'); assert.equal(await vis('#plats'), false);
      await page.click('[data-sp="lg"]'); assert.ok(await vis('#acccard'), 'Connected Accounts on Logins'); assert.ok(await vis('#plats')); assert.ok(await vis('#ytadd')); assert.equal(await vis('#chlist'), false, 'channel cards hidden on Logins');
      for (const id of ['acccard', 'plats', 'ytadd', 'chlist', 'soc', 'cbfb']) assert.equal(await page.locator(`[id="${id}"]`).count(), 1, `exactly one #${id}`);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert.ok(over <= 1, `overflow ${over}px on Logins at ${w}`);
      await page.click('[data-sp="ch"]'); const over2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); assert.ok(over2 <= 1, `overflow ${over2}px on Channels at ${w}`);
      await ctx.close();
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.stop(); }
});
