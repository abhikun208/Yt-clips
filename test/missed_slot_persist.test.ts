import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { automationTick } from '../src/publish/service.ts';
import { join } from 'node:path';
import { run } from '../src/util/proc.ts';
import { tmpDir } from './helpers.ts';

// Regression: owner saw upload times keep increasing while nothing was ever uploaded (platforms without native scheduling).
test('missed slot on a non-native-scheduling platform: new slot is SAVED, so the job is not re-planned on every tick', async () => {
  const store = new Store(':memory:'); const dataDir = tmpDir();
  store.exec(`INSERT INTO sources(id, kind, uri, authorized, channel_id) VALUES (1,'local','r',1,(SELECT id FROM channels WHERE slug='main'))`); store.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'/x','f')`);
  store.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
  store.exec(`INSERT INTO clips(id, candidate_id, output_id, edited_path, qc_pass, metadata_json) VALUES (1,1,'o1','/x.mp4',1,?)`, JSON.stringify({ title: 'T', description: 'd', tags: [] }));
  const file = join(tmpDir(), 'v.mp4'); const rr = await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=270x480:r=15:d=6', '-f', 'lavfi', '-i', 'sine=f=220:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]); assert.equal(rr.code, 0, rr.stderr); store.exec(`UPDATE clips SET edited_path=? WHERE id=1`, file);
  const old = new Date(Date.now() - 3 * 3600_000).toISOString();
  store.exec(`INSERT INTO uploads(id, clip_id, platform, state, idempotency_key, remote_id, scheduled_at) VALUES (1,1,'pinterest','SCHEDULED_OR_APPROVED','k1','manual:k1',?)`, old);
  const cfg = loadConfig(process.cwd(), { dataDir, overrides: { automation: { autoQueue: true, autoApprove: true, platforms: ['pinterest'], maxAdvancePerCycle: 5, blockGenericMetadata: false, fairShare: false, missedJob: { policy: 'reschedule', graceMinutes: 30 } }, gates: { publishEnabled: true, publicVisibilityAllowed: true } } });
  await automationTick(store, cfg);
  const a = store.get<{ scheduled_at: string }>('SELECT scheduled_at FROM uploads WHERE id=1')!.scheduled_at;
  assert.notEqual(a, old, 'new slot persisted'); assert.ok(new Date(a).getTime() > Date.now(), 'persisted slot is in the future');
  await automationTick(store, cfg); await automationTick(store, cfg);
  assert.equal(store.get<{ scheduled_at: string }>('SELECT scheduled_at FROM uploads WHERE id=1')!.scheduled_at, a, 'later ticks must NOT push the slot again');
  // slot reached (within grace): job goes now instead of being re-planned
  store.exec(`UPDATE uploads SET scheduled_at=? WHERE id=1`, new Date(Date.now() - 60_000).toISOString());
  const before = store.get<{ scheduled_at: string }>('SELECT scheduled_at FROM uploads WHERE id=1')!.scheduled_at; const r = await automationTick(store, cfg);
  assert.equal(store.get<{ scheduled_at: string }>('SELECT scheduled_at FROM uploads WHERE id=1')!.scheduled_at, before, 'due slot is not re-planned'); assert.ok((r.blocked.MANUAL_POST_REQUIRED ?? 0) + r.published >= 1, JSON.stringify(r));
});
