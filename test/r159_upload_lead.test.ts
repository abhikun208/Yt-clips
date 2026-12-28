import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick } from '../src/publish/service.ts';
import { addRoute } from '../src/accounts/routes.ts';
import { tmpDir } from './helpers.ts';

function world(lead: number) {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir(), overrides: { automation: { autoQueue: true, platforms: ['youtube_shorts'], blockGenericMetadata: false, maxAdvancePerCycle: 9, uploadLeadMin: lead }, schedule: { perDayCap: 7 } } as never });
  const s = new Store(':memory:');
  s.exec(`INSERT INTO channels(slug, name) VALUES ('decider','Decider Gaming')`);
  s.exec(`INSERT INTO destinations(id, platform, external_id, name, channel_slug, secret_ref, status) VALUES ('yt:D','youtube','yt:D','Decider Gaming','decider','sec','connected')`);
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'local','u1')`); s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/v','f')`);
  for (let i = 1; i <= 4; i++) { s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (?,1,0,10,.9,?)`, i, `c${i}`); s.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass, review, edited_path, metadata_json) VALUES (?,?,?,1,'approved','/x.mp4','{"title":"t${i} real title ${i}","description":"d${i} text","tags":["a"]}')`, i, i, `o${i}`); }
  addRoute(s, { sourceId: 1, platform: 'youtube_shorts', accountId: 'yt:D' });
  return { cfg, s };
}
test('upload waits for its slot: slot reserved early, state stays QC_PASSED, platform is not touched before slot - lead', async () => {
  const { cfg, s } = world(40);
  await automationTick(s, cfg); // queues + reserves the slot
  const far = new Date(Date.now() + 3 * 3600_000).toISOString(); s.exec(`UPDATE uploads SET scheduled_at=?`, far);
  let waited = 0; for (let i = 0; i < 3; i++) { const r = await automationTick(s, cfg); waited += r.blocked.WAIT_SLOT ?? 0; }
  const j = s.all<{ state: string; scheduled_at: string | null; remote_id: string | null }>(`SELECT state, scheduled_at, remote_id FROM uploads`);
  assert.ok(j.length >= 1); for (const x of j) { assert.equal(x.state, 'QC_PASSED', 'slot is 3 h away => nothing sent to YouTube'); assert.equal(x.remote_id, null); assert.equal(x.scheduled_at, far); }
  assert.ok(waited >= 1, 'counted as WAIT_SLOT (a wait, not a failure)');
  const near = new Date(Date.now() + 10 * 60_000).toISOString(); s.exec(`UPDATE uploads SET scheduled_at=?`, near); const r2 = await automationTick(s, cfg);
  assert.ok((r2.blocked.WAIT_SLOT ?? 0) === 0, 'slot within the 40 min lead => the upload is allowed to start');
});
test('every upload gets its slot at queue time (never NULL while waiting)', async () => {
  const { cfg, s } = world(40); for (let i = 0; i < 3; i++) await automationTick(s, cfg);
  for (const x of s.all<{ scheduled_at: string | null; state: string }>(`SELECT state, scheduled_at FROM uploads WHERE state IN ('QC_PASSED','UPLOAD_PENDING')`)) assert.ok(x.scheduled_at, 'slot reserved early');
});
