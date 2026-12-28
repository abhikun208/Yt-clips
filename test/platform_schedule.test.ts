import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { loadConfig } from '../src/config.ts';
import { createChannel, scheduleFor } from '../src/channels.ts';
import { planFromStore } from '../src/schedule/analytics.ts';
import { hourIn } from '../src/schedule/scheduler.ts';
import { tmpDir } from './helpers.ts';

const mk = () => {
  const cfg = loadConfig(process.cwd(), { dataDir: tmpDir() }); const store = new Store(':memory:');
  const ch = createChannel(store, { name: 'Alpha', config: { platforms: ['youtube_shorts', 'instagram_reels'], schedule: { perDayCap: 3, minGapMinutes: 60, jitterMinutes: 0, staggerMinutes: 0, baselineHours: [10, 14, 20], quietHours: [0, 6], platforms: { instagram_reels: { perDayCap: 1, baselineHours: [19], timezone: 'Asia/Kolkata' } } } } }, () => true);
  store.exec(`INSERT INTO videos(id, path, fingerprint) VALUES (1,'/x','f')`); store.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, fingerprint) VALUES (1,1,0,6,.5,'c')`);
  let n = 0; const clip = () => { n++; store.exec(`INSERT INTO clips(id, candidate_id, output_id, qc_pass) VALUES (?,1,?,1)`, n, `o${n}`); return n; };
  const up = (platform: string, at: Date, state = 'SCHEDULED_OR_APPROVED') => { const c = clip(); store.exec(`INSERT INTO uploads(clip_id, platform, state, scheduled_at, channel_id, idempotency_key, visibility) VALUES (?,?,?,?,?,?,'private')`, c, platform, state, at.toISOString(), ch.id, `${platform}:${c}:${at.getTime()}`); };
  return { cfg, store, ch, up };
};
const from = new Date('2026-12-01T00:00:00+05:30');

test('per-platform schedule: each platform of ONE account has its own hours / cap, others inherit the account', () => {
  const { cfg, ch } = mk();
  assert.deepEqual(scheduleFor(cfg, ch, 'instagram_reels').baselineHours, [19]); assert.equal(scheduleFor(cfg, ch, 'instagram_reels').perDayCap, 1);
  assert.deepEqual(scheduleFor(cfg, ch, 'youtube_shorts').baselineHours, [10, 14, 20]); assert.equal(scheduleFor(cfg, ch, 'youtube_shorts').perDayCap, 3);
  assert.deepEqual(scheduleFor(cfg, ch).baselineHours, [10, 14, 20]);
});
test('slots are exact Asia/Kolkata wall-clock hours, outside quiet hours, one platform never eats another platform\'s day cap', () => {
  const { cfg, store, ch, up } = mk();
  up('youtube_shorts', new Date('2026-12-01T10:00:00+05:30')); up('youtube_shorts', new Date('2026-12-01T14:00:00+05:30')); up('youtube_shorts', new Date('2026-12-01T20:00:00+05:30')); // YouTube day (3 hours = 3 posts) is FULL
  const yt = planFromStore(store, { n: 2, tz: 'Asia/Kolkata', cfg: scheduleFor(cfg, ch, 'youtube_shorts'), from, platform: 'youtube_shorts', channelId: ch.id }).slots;
  const ig = planFromStore(store, { n: 2, tz: 'Asia/Kolkata', cfg: scheduleFor(cfg, ch, 'instagram_reels'), from, platform: 'instagram_reels', channelId: ch.id }).slots;
  assert.ok(yt.length && ig.length); for (const s of [...yt, ...ig]) { const h = hourIn('Asia/Kolkata', s.at); assert.ok(h >= 6, `hour ${h} must be outside quiet hours`); }
  assert.ok(new Date(yt[0]!.at).getTime() > new Date('2026-12-01T23:59:00+05:30').getTime(), 'YouTube day-1 is full -> next slot is on a later day');
  assert.equal(hourIn('Asia/Kolkata', ig[0]!.at), 19, 'Instagram uses ITS OWN 19:00 IST slot even though YouTube is full');
  assert.equal(new Date(ig[0]!.at).toISOString(), '2026-12-01T13:30:00.000Z', '19:00 IST == 13:30 UTC exactly');
  assert.ok(new Date(ig[1]!.at).getTime() - new Date(ig[0]!.at).getTime() >= 20 * 3600_000, 'Instagram cap 1/day -> second slot is the next day');
});
test('duplicate prevention: the same clip+platform idempotency key cannot be queued twice', () => {
  const { store, ch, up } = mk(); up('instagram_reels', new Date('2026-12-01T19:00:00+05:30'));
  assert.throws(() => store.exec(`INSERT INTO uploads(clip_id, platform, state, channel_id, idempotency_key, visibility) VALUES (1,'instagram_reels','UPLOAD_PENDING',?,?,'private')`, ch.id, `instagram_reels:1:${new Date('2026-12-01T19:00:00+05:30').getTime()}`), /UNIQUE/);
});

import { updateChannel, getChannel } from '../src/channels.ts';
test('saving only a platform schedule keeps the account schedule; bad platform / hours are rejected; reset removes it', () => {
  const { store, ch } = mk();
  updateChannel(store, ch.id, { config: { schedule: { platforms: { youtube_shorts: { perDayCap: 5, baselineHours: [8, 21] } } } } }, () => true);
  const c = getChannel(store, ch.id)!; assert.equal(c.config.schedule?.perDayCap, 3, 'account cap untouched'); assert.deepEqual(c.config.schedule?.platforms, { youtube_shorts: { perDayCap: 5, baselineHours: [8, 21] } });
  assert.throws(() => updateChannel(store, ch.id, { config: { schedule: { platforms: { nosuch: { perDayCap: 1 } } } } }, () => true), /unknown platform/);
  assert.throws(() => updateChannel(store, ch.id, { config: { schedule: { platforms: { youtube_shorts: { baselineHours: [30] } } } } }, () => true), /baselineHours/);
  updateChannel(store, ch.id, { config: { schedule: { platforms: {} } } }, () => true); assert.deepEqual(getChannel(store, ch.id)!.config.schedule?.platforms, {});
});
