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

test('each platform (Instagram/Facebook/TikTok/Pinterest) opens its own add-account page with its own steps', { skip: pw ? false : 'playwright not installed', timeout: 90_000 }, async () => {
  const TOKEN = 'test-token-0123456789'; const app = createApp({ host: '127.0.0.1', port: 0, token: TOKEN, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  const browser = await pw!.chromium.launch(); const errors: string[] = [];
  try {
    const ctx = await browser.newContext({ extraHTTPHeaders: { authorization: `Bearer ${TOKEN}` }, viewport: { width: 390, height: 800 } }); const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(base + '/'); await page.waitForSelector('nav button[data-tab="accounts"]');
    await page.click('nav button[data-tab="accounts"]'); await page.click('[data-sp="lg"]');
    const want: Record<string, RegExp> = { instagram_reels: /Instagram.*Professional/s, facebook_reels: /Page ke admin/, tiktok: /Login Kit/, pinterest: /manual post/ };
    for (const [pl, re] of Object.entries(want)) {
      await page.click(`[data-plat="${pl}"]`); await page.waitForSelector('#ppGo');
      const txt: string = await page.$eval('#dlg2', (d: Element) => (d as HTMLElement).innerText); assert.match(txt, re, pl);
      await page.click('#d2x');
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.stop?.(); }
});
