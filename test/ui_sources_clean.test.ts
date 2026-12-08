import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/server/app.ts';
import { tmpDir } from './helpers.ts';

function loadPw(): { chromium: { launch(): Promise<any> } } | null { for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { return createRequire(import.meta.url)(p); } catch { /* next */ } } return null; }
const pw = loadPw();

test('Sources tab: ONE routing matrix per source; legacy Extra-destinations / Upload-permission / channel dropdown are gone', { skip: pw ? false : 'playwright not installed', timeout: 90_000 }, async () => {
  const T = 'test-token-0123456789'; const h = { authorization: `Bearer ${T}`, 'content-type': 'application/json' };
  const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir: tmpDir(), autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  const browser = await pw!.chromium.launch(); const errors: string[] = [];
  try {
    const ch = await (await fetch(base + '/api/channels', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Yashh Comedy' }) })).json() as { channel: { slug: string } };
    const src = await (await fetch(base + '/api/sources', { method: 'POST', headers: h, body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', authorized: true }) })).json() as { id?: number; sourceId?: number }; const sid = (src.id ?? src.sourceId)!;
    await fetch(`${base}/api/sources/${sid}/destinations`, { method: 'POST', headers: h, body: JSON.stringify({ channel: ch.channel.slug, platform: 'youtube_shorts' }) }); // a legacy row must NOT resurface as UI
    const ctx = await browser.newContext({ extraHTTPHeaders: { authorization: `Bearer ${T}` }, viewport: { width: 390, height: 800 } }); const page = await ctx.newPage(); page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(base + '/'); await page.waitForSelector('nav button[data-tab="sources"]'); await page.click('nav button[data-tab="sources"]');
    await page.waitForSelector('[data-rmopen]', { timeout: 15000 });
    const txt = await page.$eval('#t-sources', (e: Element) => (e as HTMLElement).innerText);
    assert.match(txt, /Routing matrix/); assert.doesNotMatch(txt, /Extra destinations|Upload permission|Select Target Platforms/);
    for (const sel of ['[data-smen]', '[data-smpre]', '[data-pd]', '[data-pb]', 'select[data-sm]']) assert.equal(await page.$(sel), null, sel + ' must not exist');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.stop?.(); }
});

test('queue tab has the Pipeline board (Kanban columns) drawn from /api/uploads', async () => {
  const { readFileSync } = await import('node:fs'); const html = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
  for (const w of ['id="kb"', 'function kbDraw', 'QC / Review', 'Scheduled', 'Blocked / Failed', 'NO ROUTES CONFIGURED']) assert.ok(html.includes(w), w);
  assert.match(html, /async function upsLoad\(\)\{distLoad\(\);const u=await api\('\/api\/uploads'\);kbDraw\(u\.uploads\);/);
});
