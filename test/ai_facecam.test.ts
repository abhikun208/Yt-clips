import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { tmpDir } from './helpers.ts';
import { parseFacecamBox, agreeBox, aiFacecam, AI_FACECAM_DAILY_CAP } from '../src/edit/aifacecam.ts';

test('parseFacecamBox accepts a plausible box (fraction or percent) and rejects everything else', () => {
  assert.deepEqual(parseFacecamBox('{"facecam":{"x":0.7,"y":0.02,"w":0.28,"h":0.33}}'), { x: 0.7, y: 0.02, w: 0.28, h: 0.33 });
  const pct = parseFacecamBox('sure: {"facecam":{"x":70,"y":2,"w":28,"h":33}}')!; assert.ok(Math.abs(pct.x - 0.7) < 1e-9 && Math.abs(pct.w - 0.28) < 1e-9);
  for (const bad of ['{"facecam":null}', 'no json', '{"facecam":{"x":0.1,"y":0.1,"w":0.02,"h":0.02}}', '{"facecam":{"x":0.8,"y":0.1,"w":0.5,"h":0.3}}', '{"facecam":{"x":0,"y":0,"w":1,"h":1}}', '{"facecam":{"x":"a","y":0,"w":0.3,"h":0.3}}', '{"facecam":{"x":0.1,"y":0.1,"w":0.5,"h":0.05}}', '{"facecam":{"x":-0.5,"y":0.1,"w":0.3,"h":0.3}}']) assert.equal(parseFacecamBox(bad), null, bad);
});
test('agreeBox needs 2 agreeing frames; a lone or scattered answer is not trusted', () => {
  const a = { x: 0.7, y: 0.02, w: 0.28, h: 0.33 };
  assert.ok(agreeBox([a, { ...a, x: 0.71 }, null])); assert.equal(agreeBox([a, null, null]), null); assert.equal(agreeBox([a, { x: 0.05, y: 0.6, w: 0.25, h: 0.3 }, null]), null);
});

function world() { const dir = tmpDir(); const cfg = loadConfig(process.cwd(), { dataDir: dir }); const store = new Store(':memory:'); const mp4 = join(dir, 's.mp4'); spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=10', '-t', '6', '-pix_fmt', 'yuv420p', mp4]); return { cfg, store, mp4 }; }
const reply = (content: string, status = 200): typeof fetch => (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status })) as typeof fetch;
const chain = [{ baseUrl: 'https://vision.example.com/v1', apiKey: 'k', model: 'gemini-2.5-flash' }];

test('aiFacecam: agreeing boxes become the facecam (counts requests); "none" and provider 403 stay local', async () => {
  const { cfg, store, mp4 } = world();
  const g = await aiFacecam(store, cfg, mp4, 6, reply('{"facecam":{"x":0.7,"y":0.02,"w":0.28,"h":0.33}}'), chain);
  assert.ok(g && g.rect && Math.abs(g.rect.x - 0.7) < 0.01 && g.note.startsWith('ai-vision') && g.zone === 'tr');
  assert.equal(Number(store.get<{ v: string }>(`SELECT v FROM kv WHERE k LIKE 'aifc:%'`)?.v), 3, 'request count tracked');
  assert.equal(await aiFacecam(store, cfg, mp4, 6, reply('{"facecam":null}'), chain), null);
  assert.equal(await aiFacecam(store, cfg, mp4, 6, reply('{"error":"blocked"}', 403), chain), null, 'provider error: no guess');
});
test('aiFacecam: daily cap stops remote calls; disabled by config/env', async () => {
  const { cfg, store, mp4 } = world(); let calls = 0; const f = (async () => { calls++; return new Response(JSON.stringify({ choices: [{ message: { content: '{"facecam":null}' } }] })); }) as typeof fetch;
  const day = new Date().toISOString().slice(0, 10); store.exec(`INSERT INTO kv(k,v) VALUES(?,?)`, `aifc:${day}`, String(AI_FACECAM_DAILY_CAP));
  assert.equal(await aiFacecam(store, cfg, mp4, 6, f, chain), null); assert.equal(calls, 0, 'cap reached: no request sent');
  const c2 = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { vision: { enabled: false } } }); assert.equal(await aiFacecam(new Store(':memory:'), c2, mp4, 6, f, chain), null); assert.equal(calls, 0);
});
