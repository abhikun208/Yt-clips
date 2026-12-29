import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server/app.ts';
import { tmpDir } from './helpers.ts';

const TOKEN = 'test-token-0123456789'; const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', 'x-requested-with': 'fetch' };
test('r160: Home groups waiting uploads into one line; storage auto-delete endpoint answers and runs', async () => {
  const app = createApp({ host: '127.0.0.1', port: 0, token: TOKEN, dataDir: tmpDir(), autoRun: false }); const port = await app.start(); const base = `http://127.0.0.1:${port}`;
  try {
    const st = app.store;
    st.exec(`INSERT INTO sources(kind,uri,title,authorized,status,meta_json) VALUES ('youtube_video','u','t',1,'done','{}')`);
    st.exec(`INSERT INTO videos(source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES (1,'/x/y.mp4','f',1,20,640,360,30,1,'ANALYZED')`);
    st.exec(`INSERT INTO candidates(video_id,start_sec,end_sec,score,fingerprint,status) VALUES (1,0,10,0.9,'c','candidate')`);
    st.exec(`INSERT INTO clips(candidate_id,output_id,edited_path,qc_pass) VALUES (1,'o','/e',1)`);
    for (let i = 0; i < 6; i++) st.exec(`INSERT INTO uploads(clip_id,platform,idempotency_key,state,error) VALUES (1,'instagram_reels',?,'QC_PASSED','WAIT_SCHEDULE: slot ka intezaar')`, 'k' + i);
    st.exec(`INSERT INTO uploads(clip_id,platform,idempotency_key,state,error) VALUES (1,'youtube_shorts','kx','QC_PASSED','token expired')`);
    const t = await (await fetch(`${base}/api/todo`, { headers: auth })).json() as { items: { text: string }[] };
    assert.equal(t.items.filter((i) => /intezaar kar rahe/.test(i.text)).length, 1, 'one grouped line');
    assert.equal(t.items.filter((i) => /Upload #\d+ .*WAIT_/.test(i.text)).length, 0, 'no card per waiting upload');
    assert.ok(t.items.some((i) => /token expired/.test(i.text)), 'real problems stay visible');
    const g = await (await fetch(`${base}/api/storage/auto-delete`, { headers: auth })).json() as { freeAfterRender: boolean; sources: unknown[] };
    assert.equal(g.freeAfterRender, true); assert.ok(Array.isArray(g.sources));
    const p = await fetch(`${base}/api/storage/auto-delete`, { method: 'POST', headers: auth, body: '{}' }); assert.equal(p.status, 200);
  } finally { await app.stop(); }
});
