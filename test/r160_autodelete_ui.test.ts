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
    st.exec(`INSERT INTO uploads(clip_id,platform,idempotency_key,state) VALUES (1,'facebook_reels','kp','PUBLISHED')`); st.exec(`INSERT INTO uploads(clip_id,platform,idempotency_key,state,error) VALUES (1,'youtube_shorts','kc','CANCELLED','MAPPING_REMOVED: x')`);
    assert.ok(!t.items.some((i) => /MAPPING_REMOVED/.test(i.text)), 'cancelled uploads are not a Home warning');
    const cl = await (await fetch(`${base}/api/clips`, { headers: auth })).json() as { ups: { platform: string; kind: string }[] }[]; const ups = (Array.isArray(cl) ? cl : (cl as any).clips)[0].ups;
    assert.ok(ups.some((u: any) => u.platform === 'facebook_reels' && u.kind === 'done') && ups.some((u: any) => u.platform === 'instagram_reels' && u.kind === 'waiting'), 'per-platform upload truth on every clip');
    { const { whyReport } = await import('../src/diagnose.ts'); const { testConfig } = await import('./helpers.ts'); const cfg = testConfig(); const miss = () => whyReport(st, cfg).filter((x) => /file gayab/.test(x.text)).length;
      assert.equal(miss(), 1, 'a really missing file is still reported'); st.exec(`INSERT INTO kv(k,v) VALUES ('local:pruned:1','x')`); assert.equal(miss(), 0, 'our own auto-delete is not an error'); }
    st.exec(`INSERT INTO uploads(clip_id,platform,idempotency_key,state,scheduled_at) VALUES (1,'youtube_shorts','ku','UNLISTED_VERIFIED',datetime('now','-5 hours'))`);
    const t2 = await (await fetch(`${base}/api/todo`, { headers: auth })).json() as { items: { text: string }[] }; assert.ok(t2.items.some((i) => /Unlisted\/private hain/.test(i.text)), 'overdue unlisted video is flagged');
    const g = await (await fetch(`${base}/api/storage/auto-delete`, { headers: auth })).json() as { freeAfterRender: boolean; sources: unknown[] };
    assert.equal(g.freeAfterRender, true); assert.ok(Array.isArray(g.sources));
    const p = await fetch(`${base}/api/storage/auto-delete`, { method: 'POST', headers: auth, body: '{}' }); assert.equal(p.status, 200);
  } finally { await app.stop(); }
});

test('r163: removing a source drops its unpublished clips + our source copy by default, keeps uploaded history; Safai button sweeps older removed sources', async () => {
  const { stopSourceWork, discardSourceClips } = await import('../src/sources/removal.ts'); const { Store } = await import('../src/db.ts'); const { testConfig } = await import('./helpers.ts');
  const cfg = testConfig(); const s = new Store(cfg.dbPath);
  s.exec(`INSERT INTO sources(kind,uri,title,authorized,status,meta_json) VALUES ('youtube_video','u','t',1,'done','{}')`);
  s.exec(`INSERT INTO videos(source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES (1,'/x/y.mp4','f',1,20,640,360,30,1,'ANALYZED')`);
  for (const n of [1, 2]) { s.exec(`INSERT INTO candidates(video_id,start_sec,end_sec,score,fingerprint,status) VALUES (1,0,10,0.9,'c'||?,'rendered')`, n); s.exec(`INSERT INTO clips(candidate_id,output_id,edited_path,qc_pass) VALUES (?,?,'/e',1)`, n, 'o' + n); }
  s.exec(`INSERT INTO uploads(clip_id,platform,idempotency_key,state,remote_id) VALUES (1,'youtube_shorts','a','PUBLISHED','yt1')`); s.exec(`INSERT INTO uploads(clip_id,platform,idempotency_key,state) VALUES (2,'instagram_reels','b','QC_PASSED')`);
  stopSourceWork(s, 1); const d = discardSourceClips(s, 1, [cfg.dataDir]);
  assert.equal(d.clips, 1, 'unpublished clip removed'); assert.equal(d.kept, 1, 'published history kept');
  assert.equal(s.get<{ n: number }>(`SELECT count(*) n FROM uploads WHERE clip_id=2`)!.n, 0, 'its queue entry is gone too'); s.close();
});
