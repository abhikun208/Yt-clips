import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { pickArm, tuneReport, polishPackage, CTA_ARMS, MIN_PER_ARM } from '../src/seo/autotune.ts';
import { nativeMeta } from '../src/seo/platformmeta.ts';
import { testConfig } from './helpers.ts';

function seed(s: Store, n: number) { s.exec(`INSERT INTO sources(kind,uri,title,authorized,status,meta_json) VALUES ('youtube_video','u','t',1,'done','{}')`); s.exec(`INSERT INTO videos(source_id,path,fingerprint,size,duration,width,height,fps,has_audio,state) VALUES (1,'/x','f',1,20,640,360,30,1,'ANALYZED')`);
  for (let i = 1; i <= n; i++) { s.exec(`INSERT INTO candidates(video_id,start_sec,end_sec,score,fingerprint,status,category) VALUES (1,0,20,0.9,?,'rendered','gaming')`, 'c' + i); s.exec(`INSERT INTO clips(candidate_id,output_id,edited_path,qc_pass) VALUES (?,?,'/e',1)`, i, 'o' + i); } }
test('r164: styles rotate evenly, evidence decides the winner, no evidence = no claim', () => {
  const cfg = testConfig(); const s = new Store(cfg.dbPath); const N = MIN_PER_ARM * 3; seed(s, N + 1);
  const arms = Array.from({ length: N }, (_, i) => pickArm(s, i + 1, 'instagram_reels')); for (const a of CTA_ARMS) assert.equal(arms.filter((x) => x === a).length, MIN_PER_ARM, 'even rotation ' + a);
  assert.equal(pickArm(s, 1, 'instagram_reels'), arms[0], 'sticky per clip');
  assert.equal(tuneReport(s)[0]!.winner, null); assert.match(tuneReport(s)[0]!.note, /NO EVIDENCE YET/);
  const old = new Date(Date.now() - 5 * 864e5).toISOString();
  arms.forEach((a, i) => { const id = i + 1; s.exec(`INSERT INTO uploads(clip_id,platform,idempotency_key,state,remote_id) VALUES (?,'instagram_reels',?,'PUBLISHED',?)`, id, 'k' + id, 'r' + id); s.exec(`INSERT INTO analytics_snapshots(platform,remote_id,views,published_at) VALUES ('instagram_reels',?,?,?)`, 'r' + id, a === 'ask' ? 900 : 100, old); });
  const t = tuneReport(s).find((x) => x.platform === 'instagram_reels')!; assert.equal(t.winner, 'ask', t.note);
  let win = 0; for (let i = 0; i < 100; i++) { s.exec(`DELETE FROM kv WHERE k='meta:arm:${N + 1}:instagram_reels'`); if (pickArm(s, N + 1, 'instagram_reels', () => i / 100) === 'ask') win++; } assert.ok(win >= 80 && win < 100, 'winner exploited ~80%, others still explored: ' + win);
  s.close();
});
test('r164: CTA style changes the caption; polish removes junk suffix / duplicate hashtags / over-long titles', () => {
  const i = { title: 'Last zone clutch', description: 'x', hashtags: ['#freefire'], keywords: ['clutch'], language: 'hinglish', transcript: 'Bhai last zone mein akela bacha tha. Phir ek shot mein teen kill kiye.', category: 'gaming' };
  assert.match(nativeMeta('instagram_reels', { ...i, ctaArm: 'full' }).description, /Follow karo/); assert.match(nativeMeta('instagram_reels', { ...i, ctaArm: 'ask' }).description, /Comment mein batao/); assert.doesNotMatch(nativeMeta('instagram_reels', { ...i, ctaArm: 'none' }).description, /Follow karo|Comment mein batao/);
  const r = polishPackage('youtube_shorts', { title: 'Kya hua ' + 'bahut lamba '.repeat(12) + '| youtube', description: 'Hello #Shorts #freefire #freefire #youtube #a #b #c #d #e' });
  assert.ok(r.pkg.title.length <= 100 && !/\| youtube/.test(r.pkg.title)); assert.equal((r.pkg.description.match(/#freefire/g) ?? []).length, 1); assert.ok(!/#youtube/i.test(r.pkg.description) && (r.pkg.description.match(/#/g) ?? []).length <= 5); assert.ok(r.fixed.length >= 3);
  assert.equal(polishPackage('x', { title: 't', description: 'y'.repeat(400) }).pkg.description.length <= 280, true);
});
