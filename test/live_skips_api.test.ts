import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/server/app.ts';
import { Store } from '../src/db.ts';
import { tmpDir } from './helpers.ts';
import { recordLiveSkip } from '../src/watcher/liveskips.ts';

const TOKEN = 'test-token-0123456789'; const auth = { authorization: `Bearer ${TOKEN}` };
test('/api/live/skips returns total + breakdown + recent rows; UI renders them', async () => {
  const dataDir = tmpDir(); const s = new Store(join(dataDir, 'yt-clips.sqlite'));
  s.exec(`INSERT INTO sources(id,kind,uri,title,status) VALUES (1,'youtube_channel','https://youtube.com/@a/videos','A','active')`);
  recordLiveSkip(s, { sourceId: 1, code: 'no_route', detail: 'clip 3 -> main/instagram_reels: no_route: x' }); recordLiveSkip(s, { sourceId: 1, code: 'check_error', detail: 'HTTP 429' });
  s.exec(`INSERT INTO live_skips(source_id, code) VALUES (1, '')`); s.close?.();
  const app = createApp({ host: '127.0.0.1', port: 0, token: TOKEN, dataDir, autoRun: false }); const port = await app.start();
  try {
    const j = await (await fetch(`http://127.0.0.1:${port}/api/live/skips`, { headers: auth })).json() as any;
    assert.equal(j.total, 3); assert.deepEqual(j.byReason.map((x: any) => x.code).sort(), ['check_error', 'no_route', 'unknown']);
    assert.equal(j.byReason.find((x: any) => x.code === 'unknown').label, 'Unknown reason');
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/live/skips`)).status, 401);
  } finally { await app.stop(); }
  const ui = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8'); assert.ok(ui.includes('liveSkipsLoad') && ui.includes('/api/live/skips') && ui.includes('Skipped live videos'));
});
