import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { advanceUpload, queueUpload, type Adapter } from '../src/publish/machine.ts';
import { testConfig } from './helpers.ts';

// Regression: Instagram without PUBLIC_URL/tunnel must BLOCK (job stays, retried once a URL exists), never turn FAILED (FAILED jobs are never picked up again).
test('PUBLIC_URL_REQUIRED keeps the job at SCHEDULED_OR_APPROVED instead of FAILED', async () => {
  const store = new Store(':memory:');
  store.exec(`INSERT INTO sources(id, kind, uri, authorized) VALUES (1,'local','r',1)`); store.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/x','f')`);
  store.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
  store.exec(`INSERT INTO clips(id, candidate_id, output_id, edited_path, qc_pass, metadata_json) VALUES (1,1,'o1','/x.mp4',1,'{"title":"T"}')`);
  const up = queueUpload(store, 1, 'instagram_reels');
  store.exec(`UPDATE uploads SET state='SCHEDULED_OR_APPROVED', remote_id='ig:k' WHERE id=?`, up);
  const cfg = testConfig({ gates: { publishEnabled: true, publicVisibilityAllowed: true } });
  const ad = { local: true, publish: async () => { throw new Error('PUBLIC_URL_REQUIRED: Instagram needs a public HTTPS video URL.'); } } as unknown as Adapter;
  const facts = { title: 't', description: 'd', tags: [], durationSec: 20, width: 1080, height: 1920 } as never;
  await assert.rejects(advanceUpload(store, cfg, ad, up, { facts }), /PUBLIC_URL_REQUIRED/);
  assert.equal(store.get<{ state: string }>('SELECT state FROM uploads WHERE id=?', up)!.state, 'SCHEDULED_OR_APPROVED');
  assert.match(store.get<{ error: string }>('SELECT error FROM uploads WHERE id=?', up)!.error, /PUBLIC_URL_REQUIRED/);
});
