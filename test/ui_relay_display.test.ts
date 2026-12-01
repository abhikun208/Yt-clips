import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/server/app.ts';
import { reviveTunnel } from '../src/ops/tunnel.ts';
import { tmpDir } from './helpers.ts';

function loadPw(): { chromium: { launch(): Promise<any> } } | null { for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { return createRequire(import.meta.url)(p); } catch { /* next */ } } return null; }
const pw = loadPw(); const T = 'test-token-0123456789';

// Regression (owner recording 104706): with the permanent Relay ON the screen still showed the random tunnel link as "register this in Meta", so the owner replaced the permanent URI in Meta and Facebook answered "URL blocked".
test('Relay ON: Settings screen shows the permanent relay redirect, never a random tunnel link', { skip: pw ? false : 'playwright not installed' }, async () => {
  const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  const h = { authorization: `Bearer ${T}`, 'content-type': 'application/json' };
  const browser = await pw!.chromium.launch();
  try {
    const rr = await fetch(base + '/api/oauth/relay', { method: 'POST', headers: h, body: JSON.stringify({ on: true }) }); const relay = (await rr.json() as { relay: string }).relay; assert.match(relay, /^https:\/\/.+oauth-relay\.html$/);
    await fetch(base + '/api/oauth/base', { method: 'POST', headers: h, body: JSON.stringify({ url: 'https://random-words-here.trycloudflare.com' }) }); // owner saved a random tunnel link too
    const s = await (await fetch(base + '/api/settings', { headers: h })).json() as { redirects: { facebook: string; tiktok: string } }; assert.equal(s.redirects.facebook, relay); assert.equal(s.redirects.tiktok, relay);
    const ctx = await browser.newContext({ extraHTTPHeaders: { authorization: `Bearer ${T}` }, viewport: { width: 412, height: 800 } }); const page = await ctx.newPage();
    await page.goto(base + '/'); await page.click('nav button[data-tab="accounts"]'); await page.waitForSelector('#chlist .card', { timeout: 15000 }); await page.click('[data-sp="lg"]');
    await page.waitForFunction((r: string) => document.querySelector('#cbfb')?.textContent === r, relay, { timeout: 10000 });
    assert.equal(await page.textContent('#cbfb'), relay); assert.equal(await page.textContent('#cbtt'), relay); assert.ok(!/trycloudflare/.test(await page.textContent('#cbfb') ?? ''));
    await ctx.close();
  } finally { await browser.close(); await app.stop(); }
});
test('reviveTunnel does nothing when this server never started a tunnel', async () => { assert.equal(await reviveTunnel(), null); });
