import test from 'node:test';
import assert from 'node:assert/strict';
import { pinComment } from '../src/seo/platformmeta.ts';
import { Store } from '../src/db.ts';
import { addYoutubeSource } from '../src/sources/youtube.ts';
import { testConfig } from './helpers.ts';

test('r165 pinComment: per-platform friendly first comment, YouTube asks to subscribe', () => {
  const yt = pinComment('youtube_shorts', { title: 'Kya funny moment tha', language: 'hi' });
  const ig = pinComment('instagram', { title: 'Kya funny moment tha', language: 'en' });
  assert.match(yt, /^📌/); assert.match(yt, /Subscribe/); assert.match(ig, /Follow/); assert.notEqual(yt, ig);
});

test('r165 duplicate source: same YouTube video added twice (even via 2 URL forms) is one source', () => {
  const cfg = testConfig(); const s = new Store(cfg.dbPath);
  const a = addYoutubeSource(s, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', true);
  const b = addYoutubeSource(s, 'https://youtu.be/dQw4w9WgXcQ', true);
  assert.equal(b.duplicate, true); assert.equal(b.id, a.id);
  assert.equal(s.get<{ n: number }>("SELECT COUNT(*) n FROM sources WHERE kind='youtube_video'")!.n, 1);
});

test('r166 removing a YouTube channel keeps its connected Facebook/Instagram accounts and their routes; channel is soft-removed (hidden), YouTube routes off', async () => {
  const { updateChannel, getChannel } = await import('../src/channels.ts');
  const cfg = testConfig(); const s = new Store(cfg.dbPath);
  s.exec(`INSERT INTO channels(slug,name,profile,config_json) VALUES ('ak','Akkio','general','{"platforms":["youtube_shorts","facebook_reels"]}')`);
  s.exec(`INSERT INTO sources(id,kind,uri,title) VALUES (1,'youtube_channel','u','S')`);
  s.exec(`INSERT INTO destinations(id,platform,name,external_id,secret_ref,status,enabled,channel_slug) VALUES ('fb:1','facebook','Akkio','1','s','connected',1,'ak'),('yt:1','youtube','Akkio YT','1','s','connected',1,'ak')`);
  s.exec(`INSERT INTO source_routes(source_id,platform,account_id,enabled) VALUES (1,'facebook_reels','fb:1',1),(1,'youtube_shorts','yt:1',1)`);
  const id = s.get<{ id: number }>(`SELECT id FROM channels WHERE slug='ak'`)!.id;
  const ch = updateChannel(s, id, { archived: true }, () => true);
  assert.equal(ch.archived, false); assert.equal(ch.config.ytRemoved, true); assert.ok(!ch.config.platforms!.includes('youtube_shorts'));
  assert.equal(s.get<{ enabled: number }>(`SELECT enabled FROM source_routes WHERE account_id='fb:1'`)!.enabled, 1); assert.equal(s.get<{ enabled: number }>(`SELECT enabled FROM source_routes WHERE account_id='yt:1'`)!.enabled, 0);
  s.exec(`UPDATE destinations SET status='disconnected' WHERE id='fb:1'`); const id2 = id; assert.equal(updateChannel(s, id2, { archived: true }, () => true).archived, true, 'no live accounts left -> a normal archive'); void getChannel;
});

test('r166 soft mode: whisper threads capped on weak devices; short niche hashtags (#bgmi) survive on Instagram', async () => {
  const { sttThreads } = await import('../src/analysis/localStt.ts'); const { nativeMeta } = await import('../src/seo/platformmeta.ts');
  const prev = process.env.YT_CLIPS_LITE; process.env.YT_CLIPS_LITE = '1'; try { assert.equal(sttThreads(testConfig()), 2); } finally { if (prev === undefined) delete process.env.YT_CLIPS_LITE; else process.env.YT_CLIPS_LITE = prev; }
  const o = nativeMeta('instagram_reels', { title: 'Last zone me 1v4 clutch', description: 'Insane clutch in the final zone.', hashtags: ['#bgmi'], keywords: ['bgmi clutch'], language: 'hinglish', category: 'gaming' } as never);
  assert.ok(o.hashtags.includes('#bgmi'), o.hashtags.join(' '));
});

test('r167 schedule: hours the owner tapped are used EXACTLY (measured analytics + auto-filled hours never override them)', async () => {
  const { planSlots, preferredHours } = await import('../src/schedule/scheduler.ts');
  const cfg = { perDayCap: 4, minGapMinutes: 60, quietHours: [0, 6] as [number, number], baselineHours: [7, 12, 19, 22], jitterMinutes: 10, ownerPicked: true };
  const stats = [{ hour: 10, views: 9000, samples: 20 }, { hour: 14, views: 8000, samples: 20 }];
  assert.deepEqual(preferredHours(stats, cfg).hours, [7, 12, 19, 22]);
  assert.notDeepEqual(preferredHours(stats, { ...cfg, ownerPicked: false }).hours, [7, 12, 19, 22], 'without owner hours the measured ones still win');
  const slots = planSlots(8, { from: new Date('2026-12-31T00:00:00Z'), tz: 'Asia/Kolkata', cfg, stats, asap: false });
  assert.ok(slots.length >= 4 && slots.every((x) => [7, 12, 19, 22].includes(Math.floor(((x.at.getTime() + 19800000 + 1800000) / 3600000) % 24))), slots.map((x) => x.at.toISOString()).join(','));
});
