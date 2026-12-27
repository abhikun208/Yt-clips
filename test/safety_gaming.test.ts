import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenText } from '../src/publish/safety.ts';
test('game banter "I will kill you" only warns for a game clip; real threats and non-game text still block', () => {
  const t = 'Hey, I will kill you 10 times, this die';
  assert.equal(screenText(t).find((r) => r.category === 'violent_threat')?.severity, 'block');
  assert.equal(screenText(t, { gaming: true }).find((r) => r.category === 'violent_threat')?.severity, 'warn');
  assert.equal(screenText('bomb the school tomorrow', { gaming: true }).find((r) => r.category === 'violent_threat')?.severity, 'block');
  assert.equal(screenText('kill yourself', { gaming: true })[0]?.severity, 'block');
});

import { Store } from '../src/db.ts';
import { testConfig, makeFixture, tmpDir } from './helpers.ts';
import { join } from 'node:path';
import { automationTick as tick } from '../src/publish/service.ts';
test('a safety-failed upload of a game clip is moved back to QC by the tick (self-heal); a real threat stays failed', async () => {
  const cfg = testConfig(); const s = new Store(cfg.dbPath); const vid = join(tmpDir(), 'c.mp4'); await makeFixture(vid, 6);
  s.exec("INSERT INTO sources(id, kind, uri, channel_id) VALUES (9,'local','u',1)"); s.exec("INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,9,'/v','f')");
  const mk = (id: number, tx: string, title: string) => { s.exec("INSERT INTO candidates(id,video_id,start_sec,end_sec,score,transcript,fingerprint) VALUES (?,1,0,30,0.5,?,?)", id, tx, `fp${id}`); s.exec("INSERT INTO clips(id,candidate_id,output_id,edited_path,metadata_json,qc_pass) VALUES (?,?,?,?,?,1)", id, id, `o${id}`, vid, JSON.stringify({ title, description: 'd', tags: [] })); s.exec("INSERT INTO uploads(id,clip_id,platform,state,error,idempotency_key) VALUES (?,?,'youtube_shorts','QC_FAILED','safety: violent_threat',?)", id, id, `k${id}`); };
  mk(1, 'I will kill you 10 times', 'Pubg Battle Royale Reaction #Shorts'); mk(2, 'I will kill you', 'My day vlog');
  try { await tick(s, cfg); } catch { /* adapters not configured in test: only the sweep matters */ }
  assert.notEqual(s.get<{ state: string }>('SELECT state FROM uploads WHERE id=1')!.state, 'QC_FAILED');
  assert.equal(s.get<{ state: string }>('SELECT state FROM uploads WHERE id=2')!.state, 'QC_FAILED');
});
