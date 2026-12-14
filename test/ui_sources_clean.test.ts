import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createApp } from '../src/server/app.ts';
import { join } from 'node:path';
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
    await page.waitForSelector('[data-rmeverywhere]', { timeout: 15000 }); // route panel's old "+ Add route" button was replaced by one-tap account chips (r116)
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

test('Sources tab: one tap on an account chip adds the route, a second tap turns it off; "sab connected" skips disconnected accounts', { skip: pw ? false : 'playwright not installed', timeout: 90_000 }, async () => {
  const T = 'test-token-0123456789'; const h = { authorization: `Bearer ${T}`, 'content-type': 'application/json' }; const dataDir = tmpDir();
  const app = createApp({ host: '127.0.0.1', port: 0, token: T, dataDir, autoRun: false }); const base = `http://127.0.0.1:${await app.start()}`;
  const browser = await pw!.chromium.launch(); const errors: string[] = [];
  try {
    const { Store } = await import('../src/db.ts'); const { loadConfig } = await import('../src/config.ts'); const st = new Store(loadConfig(process.cwd(), { dataDir }).dbPath);
    const { SecretStore } = await import('../src/publish/secrets.ts'); const sec = new SecretStore(join(dataDir, 'secrets'), undefined);
    for (const [id, pf, nm] of [['fb:1', 'facebook', 'Team Shinzooo'], ['ig:2', 'instagram', 'Team Shinzooo IG']] as [string, string, string][]) st.exec(`INSERT INTO destinations(id, platform, external_id, name, secret_ref, status) VALUES (?,?,?,?,?, 'connected')`, id, pf, id, nm, 'ref-' + pf!), sec.write('ref-' + pf!, { access_token: 'x', page_id: '1', ig_user_id: '2' });
    const src = await (await fetch(base + '/api/sources', { method: 'POST', headers: h, body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', authorized: true }) })).json() as { id?: number; sourceId?: number }; const sid = (src.id ?? src.sourceId)!;
    const ctx = await browser.newContext({ extraHTTPHeaders: { authorization: `Bearer ${T}` }, viewport: { width: 390, height: 800 } }); const page = await ctx.newPage(); page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(base + '/'); await page.waitForSelector('nav button[data-tab="sources"]'); await page.click('nav button[data-tab="sources"]');
    await page.waitForSelector('.rmchip', { timeout: 15000 });
    const routes = async () => ((await (await fetch(`${base}/api/sources/${sid}/routes`, { headers: h })).json()) as { routes: { enabled: number | boolean }[] }).routes;
    await page.click('[data-rmtog="facebook_reels|fb:1"]'); await page.waitForSelector('[data-rmtog="facebook_reels|fb:1"].on');
    assert.equal((await routes()).filter((r) => r.enabled).length, 1);
    await page.click('[data-rmtog="facebook_reels|fb:1"]'); await page.waitForSelector('[data-rmtog="facebook_reels|fb:1"]:not(.on)');
    assert.equal((await routes()).filter((r) => r.enabled).length, 0);
    await page.click('[data-rmeverywhere]'); await page.waitForTimeout(800); // fixture accounts are 'disconnected' (status is derived from real secrets), so bulk-select must skip them and add nothing
    assert.equal((await routes()).filter((r) => r.enabled).length, 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await app.stop?.(); }
});
