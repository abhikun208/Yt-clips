import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { queueUpload, advanceUpload, DryRunAdapter, RETRY_DELAYS_SEC, type ClipFacts } from '../src/publish/machine.ts';
import { tmpDir } from './helpers.ts';

function seed() {
  const s = new Store(':memory:');
  s.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`);
  s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,10,.5,'c')`);
  s.exec(`INSERT INTO clips(id, candidate_id, output_id, edited_path, qc_pass) VALUES (1,1,'o1','/tmp/o1.mp4',1)`);
  return s;
}
const facts: ClipFacts = { width: 1080, height: 1920, duration: 30, title: 't', description: 'd', qcPass: true, authorized: true };
const cfg = () => loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { gates: { publishEnabled: true } } });
const row = (s: Store, id: number) => s.get<{ state: string; error: string; retry_count: number; retry_at: string | null }>('SELECT state, error, retry_count, retry_at FROM uploads WHERE id=?', id)!;

test('retry schedule: 1 min, 5 min, 1 hour, max 3 retries', () => { assert.deepEqual(RETRY_DELAYS_SEC, [60, 300, 3600]); });

test('failure -> backoff retries with exact reason, FAILED only after exhaustion, success resets counters', async () => {
  const s = seed(); const c = cfg(); const bad = new DryRunAdapter(); bad.upload = async () => { throw new Error('HTTP 503 backend error'); };
  const id = queueUpload(s, 1, 'youtube_shorts');
  await advanceUpload(s, c, bad, id, { facts }); await advanceUpload(s, c, bad, id, { facts });
  for (let n = 1; n <= 3; n++) {
    await assert.rejects(advanceUpload(s, c, bad, id, { facts }), /503/);
    const r = row(s, id); assert.equal(r.state, 'UPLOADING'); assert.equal(r.retry_count, n); assert.ok(r.retry_at); assert.match(r.error, new RegExp(`^RETRY ${n}/3`)); assert.match(r.error, /HTTP 503 backend error/, 'exact reason kept');
  }
  const w = s.get<{ d: number }>(`SELECT (strftime('%s', retry_at) - strftime('%s','now')) d FROM uploads WHERE id=?`, id)!.d; assert.ok(w > 3500 && w <= 3600, 'third wait is ~1 hour');
  await assert.rejects(advanceUpload(s, c, bad, id, { facts }), /503/);
  const f = row(s, id); assert.equal(f.state, 'FAILED'); assert.match(f.error, /^RETRIES_EXHAUSTED 3\/3: HTTP 503/);
  assert.equal(f.retry_count, 0);
});

test('a retry that succeeds clears retry state', async () => {
  const s = seed(); const c = cfg(); const flaky = new DryRunAdapter(); const real = flaky.upload.bind(flaky); let n = 0;
  flaky.upload = async (...a: Parameters<typeof real>) => { if (n++ === 0) throw new Error('blip'); return real(...a); };
  const id = queueUpload(s, 1, 'youtube_shorts');
  await advanceUpload(s, c, flaky, id, { facts }); await advanceUpload(s, c, flaky, id, { facts });
  await assert.rejects(advanceUpload(s, c, flaky, id, { facts }), /blip/); assert.equal(row(s, id).retry_count, 1);
  await advanceUpload(s, c, flaky, id, { facts });
  const r = row(s, id); assert.equal(r.retry_count, 0); assert.equal(r.retry_at, null); assert.notEqual(r.state, 'FAILED');
});

test('automation skips an upload until retry_at, then picks it up again', async () => {
  const { automationTick } = await import('../src/publish/service.ts');
  const s = seed(); const c = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms: ['youtube_shorts'], blockGenericMetadata: false } } });
  s.exec(`UPDATE clips SET metadata_json=? WHERE id=1`, JSON.stringify({ title: 'Real title from the video', description: 'd', tags: ['a'] }));
  const id = queueUpload(s, 1, 'youtube_shorts');
  s.exec(`UPDATE uploads SET retry_count=1, retry_at=datetime('now','+1 hour'), error='RETRY 1/3 x' WHERE id=?`, id);
  const w = await automationTick(s, c);
  assert.deepEqual(w.errors, [], 'waiting for retry_at: not even attempted');
  s.exec(`UPDATE uploads SET retry_at=datetime('now','-1 minute') WHERE id=?`, id);
  const d = await automationTick(s, c);
  assert.equal(d.errors.length + (d.blocked.RENDER_WAIT ?? 0), 1, 'due: attempted again (clip file is a fake path here; a missing file is now a counted RENDER_WAIT, not a per-tick error)');
});

test('uploadLimitExceeded / quota / auth errors never burn a retry and never become FAILED (they pause the channel instead)', async () => {
  for (const msg of ['QUOTA_EXCEEDED: UPLOAD_LIMIT main: uploadLimitExceeded', 'AUTH_EXPIRED: login again', 'PUBLIC_URL_REQUIRED: set it']) {
    const s = seed(); const c = cfg(); const bad = new DryRunAdapter(); bad.upload = async () => { throw new Error(msg); };
    const id = queueUpload(s, 1, 'youtube_shorts'); await advanceUpload(s, c, bad, id, { facts }); await advanceUpload(s, c, bad, id, { facts });
    for (let i = 0; i < 5; i++) await assert.rejects(advanceUpload(s, c, bad, id, { facts }));
    const r = row(s, id); assert.equal(r.retry_count, 0, msg); assert.equal(r.retry_at, null); assert.notEqual(r.state, 'FAILED', msg);
  }
});
