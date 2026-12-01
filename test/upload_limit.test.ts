import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { createChannel } from '../src/channels.ts';
import { getPause, listPauses, setUploadLimitPause, rescheduleAfterPause, cooldownMs, clearPause } from '../src/publish/pause.ts';
import { tmpDir } from './helpers.ts';

const mk = () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const store = new Store(':memory:');
  const a = createChannel(store, { name: 'Alpha', config: { platforms: ['youtube_shorts'] } }, () => true); const b = createChannel(store, { name: 'Beta', config: { platforms: ['youtube_shorts'] } }, () => true);
  store.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`); store.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
  let n = 0; const up = (ch: { id: number }, at: Date, state = 'SCHEDULED_OR_APPROVED') => { n++; store.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass) VALUES (?,1,?,1)`, n, `o${n}`); store.exec(`INSERT INTO uploads(clip_id, platform, state, scheduled_at, channel_id, idempotency_key, visibility) VALUES (?,?,?,?,?,?,'private')`, n, 'youtube_shorts', state, at.toISOString(), ch.id, `k${n}`); return n; };
  return { cfg, store, a, b, up };
};
const T0 = new Date('2026-12-01T10:00:00Z').getTime();

test('cooldown: 12h -> 24h -> 48h (capped), configurable', () => {
  const { cfg } = mk(); assert.equal(cooldownMs(cfg, 0), 12 * 3600e3); assert.equal(cooldownMs(cfg, 1), 24 * 3600e3); assert.equal(cooldownMs(cfg, 2), 48 * 3600e3); assert.equal(cooldownMs(cfg, 4), 48 * 3600e3);
  cfg.automation.uploadLimitCooldownHours = 6; cfg.automation.uploadLimitMaxCooldownHours = 10; assert.equal(cooldownMs(cfg, 0), 6 * 3600e3); assert.equal(cooldownMs(cfg, 3), 10 * 3600e3);
});
test('pause is per account+platform: other account unaffected; repeated hit while paused does not grow; expiry clears', () => {
  const { cfg, store, a, b } = mk();
  const p1 = setUploadLimitPause(store, cfg, a, 'youtube_shorts', 'uploadLimitExceeded', T0); assert.equal(p1.until, T0 + 12 * 3600e3);
  assert.ok(getPause(store, a.id, 'youtube_shorts', T0 + 1)); assert.equal(getPause(store, b.id, 'youtube_shorts', T0 + 1), null); assert.equal(getPause(store, a.id, 'instagram_reels', T0 + 1), null);
  const again = setUploadLimitPause(store, cfg, a, 'youtube_shorts', 'x', T0 + 1000); assert.equal(again.hits, 1, 'still paused -> same hit');
  assert.equal(getPause(store, a.id, 'youtube_shorts', p1.until + 1), null, 'expired -> publishing resumes by itself');
  const p2 = setUploadLimitPause(store, cfg, a, 'youtube_shorts', 'again', p1.until + 60_000); assert.equal(p2.hits, 2); assert.equal(p2.until - (p1.until + 60_000), 24 * 3600e3, 'second hit -> 24h');
  assert.equal(listPauses(store, T0 + 1).length, 1); clearPause(store, a.id, 'youtube_shorts'); assert.equal(listPauses(store, T0 + 1).length, 0);
});
test('reschedule: pending uploads of the paused account move after resume, state kept; other account untouched', () => {
  const { cfg, store, a, b, up } = mk(); const until = T0 + 12 * 3600e3;
  const ids = [up(a, new Date(T0 + 3600e3)), up(a, new Date(T0 + 7200e3)), up(a, new Date(T0 + 3 * 86400e3))]; const other = up(b, new Date(T0 + 3600e3));
  const n = rescheduleAfterPause(store, cfg, a, 'youtube_shorts', until); assert.equal(n, 2, 'only the two before `until`');
  for (const id of ids.slice(0, 2)) { const r = store.get<{ scheduled_at: string; state: string }>('SELECT scheduled_at, state FROM uploads WHERE id=(SELECT id FROM uploads WHERE clip_id=?)', id)!; assert.ok(new Date(r.scheduled_at).getTime() >= until, 'after resume: ' + r.scheduled_at); assert.equal(r.state, 'SCHEDULED_OR_APPROVED'); }
  assert.equal(store.get<{ scheduled_at: string }>('SELECT scheduled_at FROM uploads WHERE clip_id=?', other)!.scheduled_at, new Date(T0 + 3600e3).toISOString(), 'Beta unchanged');
  assert.equal(store.get<{ n: number }>(`SELECT count(*) n FROM uploads WHERE state='FAILED'`)!.n, 0);
});

import { advance } from '../src/publish/service.ts';
test('QUOTA_PAUSED guard: advance() on a paused account makes no API call, keeps state, never FAILED, writes a readable message', async () => {
  const { cfg, store, a, up } = mk(); const id = up(a, new Date(T0), 'UPLOAD_PENDING');
  const uid = store.get<{ id: number }>('SELECT id FROM uploads WHERE clip_id=?', id)!.id;
  setUploadLimitPause(store, cfg, a, 'youtube_shorts', 'uploadLimitExceeded', Date.now());
  const r = await advance(store, cfg, uid) as { state: string; blocked?: string };
  assert.equal(r.state, 'UPLOAD_PENDING'); assert.match(r.blocked ?? '', /^QUOTA_PAUSED: Alpha/);
  const row = store.get<{ state: string; error: string }>('SELECT state, error FROM uploads WHERE id=?', uid)!; assert.equal(row.state, 'UPLOAD_PENDING'); assert.match(row.error, /Alpha paused until .* IST/);
});

import { automationTick } from '../src/publish/service.ts';
import { loadConfig as loadCfgHeal } from '../src/config.ts';
import { tmpDir as tmpHeal } from './helpers.ts';
test('legacy FAILED uploads that died on uploadLimitExceeded are revived once (nothing was uploaded); other FAILED stay FAILED', async () => {
  const store = new Store(':memory:'); const cfg = loadCfgHeal(process.cwd(), { dataDir: tmpHeal(), overrides: { automation: { autoQueue: false, platforms: ['youtube_shorts'], blockGenericMetadata: false } } });
  store.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`); store.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
  for (const i of [1, 2, 3]) store.exec(`INSERT INTO clips(id, candidate_id, output_id, edited_path, qc_pass, metadata_json) VALUES (?,1,?,'/x.mp4',1,'{"title":"T"}')`, i, `o${i}`);
  store.exec(`INSERT INTO uploads(id, clip_id, platform, state, idempotency_key, error) VALUES (1,1,'youtube_shorts','FAILED','k1','videos.insert (init) failed: HTTP 400 uploadLimitExceeded')`);
  store.exec(`INSERT INTO uploads(id, clip_id, platform, state, idempotency_key, error) VALUES (2,2,'youtube_shorts','FAILED','k2','videos.update failed: HTTP 400 invalidPublishAt')`);
  store.exec(`INSERT INTO uploads(id, clip_id, platform, state, idempotency_key, error, remote_id) VALUES (3,3,'youtube_shorts','FAILED','k3','HTTP 400 uploadLimitExceeded','yt:abc')`);
  await automationTick(store, cfg);
  const st = (id: number) => store.get<{ state: string }>('SELECT state FROM uploads WHERE id=?', id)!.state;
  assert.notEqual(st(1), 'FAILED'); assert.equal(st(2), 'FAILED'); assert.equal(st(3), 'FAILED');
  store.exec(`UPDATE uploads SET state='FAILED', error='HTTP 400 uploadLimitExceeded' WHERE id=1`); await automationTick(store, cfg); assert.equal(st(1), 'FAILED', 'heal runs only once');
});
