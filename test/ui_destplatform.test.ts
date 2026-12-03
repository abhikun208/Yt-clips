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

test('click-through: one channel mapped to 2 platforms shows 2 LABELLED chips; editing the Instagram chip never touches/creates the YouTube row', { skip: pw ? false : 'playwright not installed', timeout: 90_000 }, async () => {
  const T = 'test-token-0123456789'; const h = { authorization: `Bearer ${T}`, 'content-type': 'application/json' };
  const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  const browser = await pw!.chromium.launch(); const errors: string[] = [];
  try {
    const ch = await (await fetch(base + '/api/channels', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Yashh Comedy' }) })).json() as { channel: { slug: string } };
    const src = await (await fetch(base + '/api/sources', { method: 'POST', headers: h, body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', authorized: true }) })).json() as { id?: number; sourceId?: number };
    const sid = (src.id ?? src.sourceId)!;
    for (const platform of ['youtube_shorts', 'instagram_reels']) assert.equal((await fetch(`${base}/api/sources/${sid}/destinations`, { method: 'POST', headers: h, body: JSON.stringify({ channel: ch.channel.slug, platform }) })).status, 200);
    const ctx = await browser.newContext({ extraHTTPHeaders: { authorization: `Bearer ${T}` }, viewport: { width: 390, height: 800 } }); const page = await ctx.newPage();
    page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(base + '/'); await page.waitForSelector('nav button[data-tab="sources"]'); await page.click('nav button[data-tab="sources"]');
    await page.waitForSelector('[data-smen]', { timeout: 15000 });
    const labels: string[] = await page.$$eval('[data-smen]', (els: Element[]) => els.map((e) => (e.parentElement as HTMLElement).innerText.trim()));
    const uniq = [...new Set(labels)]; assert.equal(uniq.length, 2, JSON.stringify(labels)); /* the same source is drawn in 2 panels (Source->channel map + Sources list), so chips may repeat; DB rows are asserted below */ assert.ok(labels.some((l) => /Yashh Comedy.*YouTube Shorts/.test(l)) && labels.some((l) => /Yashh Comedy.*Instagram Reels/.test(l)), JSON.stringify(labels));
    await page.click('[data-smen$="|instagram_reels"]'); await page.waitForTimeout(800);
    type R = { mappings: { platform: string; enabled: boolean }[] };
    let r = (await (await fetch(`${base}/api/sources/${sid}/destinations`, { headers: h })).json()) as R;
    for (let i = 0; i < 30 && r.mappings.find((m) => m.platform === 'instagram_reels')?.enabled !== false; i++) { await new Promise((x) => setTimeout(x, 250)); r = (await (await fetch(`${base}/api/sources/${sid}/destinations`, { headers: h })).json()) as R; }
    assert.equal(r.mappings.length, 2, 'no extra row created'); assert.equal(r.mappings.find((m) => m.platform === 'instagram_reels')!.enabled, false); assert.equal(r.mappings.find((m) => m.platform === 'youtube_shorts')!.enabled, true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.stop?.(); }
});
