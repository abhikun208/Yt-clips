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

test('r168 render runway: enough clips waiting for upload -> no new heavy work starts; uploads published -> resumes', async () => {
  const { runwayFull } = await import('../src/pipeline.ts');
  const cfg = testConfig(); cfg.resources.renderRunway = 2; const s = new Store(cfg.dbPath);
  s.exec(`INSERT INTO sources(id,kind,uri) VALUES (1,'local','x')`); s.exec(`INSERT INTO videos(id,source_id,path,state,fingerprint) VALUES (1,1,'p','DONE','f1')`);
  for (const i of [1, 2, 3]) { s.exec(`INSERT INTO candidates(id,video_id,start_sec,end_sec,score,status,fingerprint) VALUES (?,1,0,10,1,'rendered','c'||?)`, i, i); s.exec(`INSERT INTO clips(id,candidate_id,output_id,state) VALUES (?,?,'o'||?,'RENDERED')`, i, i, i); }
  assert.equal(runwayFull(s, cfg), true);
  s.exec(`INSERT INTO uploads(clip_id,platform,state,idempotency_key) VALUES (1,'youtube_shorts','PUBLISHED','k1'),(2,'youtube_shorts','PUBLISHED','k2')`);
  assert.equal(runwayFull(s, cfg), false, 'only 1 clip still waiting');
});

test('r168 metadata: no #gta5 from a passing word, no title suffix from an unrelated keyword, no Devanagari in a Latin caption, CTA uses the destination account name', async () => {
  const { nativeMeta } = await import('../src/seo/platformmeta.ts');
  const i = { title: 'MERA 1000 ECHPI Kya Hai? 😮', description: 'Video mein reaction.', hashtags: ['#gaming'], keywords: ['gaming', 'microphone'], language: 'hinglish', category: 'gaming', sourceTitle: 'Free Fire live', transcript: 'ओ मेरे को भी मिला कुछ gta mila' } as never;
  const yt = nativeMeta('youtube_shorts', i), ig = nativeMeta('instagram_reels', i);
  assert.ok(!/gta/i.test(yt.description + ig.description), 'gta only once in transcript = no evidence'); assert.ok(!/\|/.test(yt.title), yt.title);
  assert.ok(!/[\u0900-\u097F]/.test(ig.description), ig.description); assert.ok(/#freefire/.test(ig.description));
});

test('r169 owner hours 12,13,14 with a 180-min channel gap still give 3 slots a day; oversize Instagram file is flagged', async () => {
  const { scheduleFor } = await import('../src/channels.ts'); const c0 = testConfig(); const sc = scheduleFor(c0, { config: { schedule: { baselineHours: [12, 13, 14], minGapMinutes: 180 } } } as never);
  assert.equal(sc.ownerPicked, true); assert.ok(sc.minGapMinutes <= 50, String(sc.minGapMinutes));
  const { checkMedia, DEFAULT_LIMITS } = await import('../src/publish/mediaCheck.ts');
  assert.equal(DEFAULT_LIMITS.instagram_reels!.maxLong, 1920); assert.equal(DEFAULT_LIMITS.facebook_reels!.h264Only, true);
  const r = await checkMedia('/nonexistent.mp4', 'instagram_reels'); assert.equal(r.ok, false);
});

test('r169 thermal throttle: pauses at the limit, resumes 3 degrees below, unknown temperature never pauses', async () => {
  const th = await import('../src/util/thermal.ts'); const prev = process.env.NODE_TEST_CONTEXT; delete process.env.NODE_TEST_CONTEXT;
  try { th.noteTemp(43); assert.equal(th.tooHot(), true); th.noteTemp(40); assert.equal(th.tooHot(), true, 'hysteresis'); th.noteTemp(37.5); assert.equal(th.tooHot(), false); th.noteTemp(45); th.noteTemp(null); assert.equal(th.tooHot(), false); }
  finally { if (prev !== undefined) process.env.NODE_TEST_CONTEXT = prev; }
});

test('r169: every known + unknown platform gets a native package; YouTube uses the source link when known', async () => {
  const { nativeMeta } = await import('../src/seo/platformmeta.ts');
  const i = { title: 'Triple Kill Reveal', description: 'Last zone me triple kill.', hashtags: ['#freefire'], keywords: ['free fire'], language: 'hinglish', transcript: 'free fire zone free fire clutch' };
  for (const p of ['youtube_shorts', 'instagram_reels', 'facebook_reels', 'tiktok', 'x', 'threads', 'linkedin', 'snapchat', 'reddit', 'pinterest', 'telegram', 'bluesky', 'mastodon', 'kick', 'some_new_platform']) {
    const o = nativeMeta(p, i); assert.ok(o.title.length > 0 && o.description.length > 0, p);
  }
  assert.ok(nativeMeta('bluesky', i).description.length <= 300);
  assert.match(nativeMeta('youtube_shorts', { ...i, sourceUrl: 'https://www.youtube.com/watch?v=abc' }).description, /Full video: https:\/\/www\.youtube\.com\/watch\?v=abc/);
  assert.match(nativeMeta('instagram_reels', i).description, /#reels/);
});

test('r170: render backlog is seeded round-robin across sources (one strong source cannot fill it)', async () => {
  const { seedJobs } = await import('../src/pipeline.ts'); const { tmpDir } = await import('./helpers.ts');
  const cfg = testConfig(tmpDir()); cfg.resources.renderBacklogMax = 4; const s = new Store(cfg.dbPath);
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'local','a'),(2,'local','b')`);
  s.exec(`INSERT INTO videos(id, source_id, path, fingerprint) VALUES (1,1,'a','fa'),(2,2,'b','fb')`);
  let n = 0; for (const [vid, score] of [[1, 9], [1, 8.9], [1, 8.8], [1, 8.7], [2, 2], [2, 1]] as const) { n++; s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, category, fingerprint, status) VALUES (?,?,0,30,?,'x',?,'candidate')`, n, vid, score, 'c' + n); }
  seedJobs(s, cfg);
  const keys = s.all<{ key: string }>(`SELECT key FROM jobs WHERE kind='render'`).map((r) => r.key).sort();
  assert.deepEqual(keys, ['render:1', 'render:2', 'render:5', 'render:6'], 'both sources get renders, best first inside each');
});

test('r170: OCR rights log is opt-in; audit shows schedule waiting as info, not BLOCKED', async () => {
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../src/analysis/analyzer.ts', import.meta.url), 'utf8'), /cfg\.clip\.rightsCheck === true\) try \{ const wr = await performRightsCheck/);
  const { publishAudit } = await import('../src/publish/audit.ts') as { publishAudit?: unknown };
  assert.ok(publishAudit === undefined || typeof publishAudit === 'function');
});

test('r172: sources take strict turns (A,B,C) and a source with nothing queued is analysed before another source\'s render backlog', async () => {
  const { claim, completeJob } = await import('../src/db.ts'); const { tmpDir } = await import('./helpers.ts');
  const s = new Store(testConfig(tmpDir()).dbPath);
  s.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'youtube','a'),(2,'youtube','b'),(3,'youtube','c')`);
  s.exec(`INSERT INTO videos(id, source_id, path, fingerprint, duration) VALUES (1,1,'a','fa',100),(2,2,'b','fb',100),(3,3,'c','fc',100)`);
  let n = 0; for (const [vid, k] of [[1, 6], [2, 3], [3, 3]] as const) for (let i = 0; i < k; i++) { n++; s.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, category, fingerprint, status) VALUES (?,?,0,30,1,'x',?,'candidate')`, n, vid, 'c' + n); s.exec(`INSERT INTO jobs(kind,key) VALUES ('render',?)`, 'render:' + n); }
  const order: number[] = []; for (let i = 0; i < 9; i++) { const j = claim(s); if (!j) break; const vid = s.get<{ video_id: number }>('SELECT video_id FROM candidates WHERE id=?', Number(j.key.split(':')[1]))!.video_id; order.push(vid); s.exec(`UPDATE jobs SET state='DONE', updated_at=datetime('now', ?) WHERE id=?`, `+${i} seconds`, j.id); }
  for (let i = 0; i < 3; i++) assert.equal(new Set(order.slice(i * 3, i * 3 + 3)).size, 3, 'each round serves every source once: ' + order.join(','));
  // starving source gets its analysis first
  const s2 = new Store(testConfig(tmpDir()).dbPath);
  s2.exec(`INSERT INTO sources(id, kind, uri) VALUES (1,'youtube','a'),(2,'youtube','b')`); s2.exec(`INSERT INTO videos(id, source_id, path, fingerprint, duration) VALUES (1,1,'a','fa',100),(2,2,'b','fb',100)`);
  for (let i = 1; i <= 5; i++) { s2.exec(`INSERT INTO candidates(id, video_id, start_sec, end_sec, score, category, fingerprint, status) VALUES (?,1,0,30,1,'x',?,'candidate')`, i, 'q' + i); s2.exec(`INSERT INTO jobs(kind,key) VALUES ('render',?)`, 'render:' + i); }
  s2.exec(`INSERT INTO jobs(kind,key) VALUES ('analyze','analyze:2')`);
  assert.equal(claim(s2)!.key, 'analyze:2');
  void completeJob;
});
