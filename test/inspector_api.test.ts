import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/server/app.ts';
import { Store } from '../src/db.ts';
import { tmpDir, makeFixture } from './helpers.ts';

const TOKEN = 'test-token-0123456789';
const auth = { authorization: `Bearer ${TOKEN}` };

test('Facecam Inspector API: detection+report JSON, annotated source frame, final frame, 404s', { timeout: 120_000 }, async () => {
  const dataDir = tmpDir(); const src = join(dataDir, 'src.mp4'); await makeFixture(src, 8);
  const mp = join(dataDir, 'm.json');
  writeFileSync(mp, JSON.stringify({ layout: 'facecam', detection: { source: 'auto', method: 'corner', zone: 'tl', confidence: 0.9, rect: { x: 0.02, y: 0.02, w: 0.2, h: 0.25 } }, qcReport: { status: 'PASS', reasons: [], checks: [] } }));
  const s = new Store(join(dataDir, 'yt-clips.sqlite'));
  s.exec(`INSERT INTO sources(id,kind,uri,title) VALUES(1,'youtube_channel','u','S')`);
  s.exec(`INSERT INTO videos(id,source_id,path,fingerprint,duration,state) VALUES(1,1,?,'fp1',8,'DONE')`, src);
  s.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,fingerprint) VALUES(1,1,0,6,.9,'f1')`);
  s.exec(`INSERT INTO clips(id,candidate_id,output_id,state,variant,edited_path,manifest_path) VALUES(1,1,'o1','QC_PASSED',1,?,?)`, src, mp);
  s.close?.();
  const app = createApp({ host: '127.0.0.1', port: 0, token: TOKEN, dataDir, autoRun: false });
  const port = await app.start(); const base = `http://127.0.0.1:${port}`;
  try {
    const j = await (await fetch(`${base}/api/clips/1/inspect`, { headers: auth })).json() as any;
    assert.equal(j.layout, 'facecam'); assert.equal(j.detection.zone, 'tl'); assert.equal(j.report.status, 'PASS'); assert.equal(j.sourceAvailable, true);
    for (const which of ['source', 'final']) {
      const r = await fetch(`${base}/api/clips/1/inspect.jpg?which=${which}&t=1`, { headers: auth }); assert.equal(r.status, 200);
      const b = Buffer.from(await r.arrayBuffer()); assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8); assert.ok(b.length > 500);
    }
    assert.equal((await fetch(`${base}/api/clips/99/inspect`, { headers: auth })).status, 404);
    assert.equal((await fetch(`${base}/api/clips/1/inspect`)).status, 401);
  } finally { await app.stop(); }
});
