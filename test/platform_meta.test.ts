import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeMeta } from '../src/seo/platformmeta.ts';

const clip = { title: 'Free Fire 1v4 clutch ka insane moment', description: 'Last zone me 1v4 clutch. Ye galti ho gayi yaar. Phir ek headshot se sab palat gaya!\n\n#freefire #clutch #gaming', hashtags: ['#freefire', '#clutch', '#gaming', '#headshot'], keywords: ['free fire', 'clutch', '1v4'], language: 'hi', transcript: 'Ye galti ho gayi yaar. Last zone me 1v4 tha. Ek headshot se sab palat gaya! Kya baat hai.', thumbnailText: 'insane 1v4' };
test('each platform gets a DIFFERENT, platform-shaped package (YT / IG / FB / TikTok / Pinterest)', () => {
  const o = Object.fromEntries(['youtube_shorts', 'instagram_reels', 'facebook_reels', 'tiktok', 'pinterest'].map((p) => [p, nativeMeta(p, clip)]));
  const titles = new Set(Object.values(o).map((x) => x.title)); assert.equal(titles.size, 5, JSON.stringify([...titles]));
  const descs = new Set(Object.values(o).map((x) => x.description)); assert.equal(descs.size, 5);
  const yt = o.youtube_shorts!, ig = o.instagram_reels!, fb = o.facebook_reels!, tt = o.tiktok!, pin = o.pinterest!;
  assert.ok(yt.title.length <= 70 && yt.hashtags[0] === '#Shorts' && yt.hashtags.length >= 3 && yt.hashtags.length <= 5 && /⏱ 0:00/.test(yt.description));
  assert.ok(ig.description.length > 20 && !ig.description.startsWith('📌') && ig.hashtags.length <= 5 && ig.hashtags.length >= 3 && ig.altText && ig.title.length <= 90);
  assert.match(fb.title, /\?$/); assert.match(fb.description, /comment/i); assert.ok(fb.hashtags.length <= 2);
  assert.ok(tt.description.length <= 130 && tt.hashtags.includes('#fyp'));
  assert.ok(pin.coverText === 'INSANE 1V4' && /\|/.test(pin.title) && pin.title.length <= 100);
  for (const x of Object.values(o)) assert.ok(!/undefined|null/.test(x.title + x.description));
});
test('truthful: only words from the clip are rearranged; a title that is already a question stays; unknown platform = unchanged', () => {
  assert.equal(nativeMeta('facebook_reels', { ...clip, title: 'Kya ye possible hai?' }).title, 'Kya ye possible hai?');
  const u = nativeMeta('whatsapp', clip); assert.ok(u.title.length > 0 && u.description.length > 0, 'r169: unknown platform gets a safe default package'); /* truthful: title comes from the clip's own words */ assert.ok(u.title === clip.title || (clip.transcript ?? '').includes(u.title.replace(/…$/, '')) || clip.title.includes(u.title));
  assert.ok(nativeMeta('instagram_reels', { title: 'x', description: '' }).title.length > 0);
});

test('cross-promotion: only owner-configured https profile URLs, only the OTHER platforms, no duplicates; empty config = unchanged', async () => {
  const { withCrossPromo } = await import('../src/seo/platformmeta.ts');
  const promo = { youtube_shorts: 'https://youtube.com/@decider', instagram_reels: 'https://instagram.com/decider', facebook_reels: 'http://insecure.example/x', tiktok: 'https://tiktok.com/@decider' };
  const yt = withCrossPromo('youtube_shorts', 'desc', promo); assert.match(yt, /Instagram: https:\/\/instagram.com\/decider/); assert.match(yt, /TikTok: /); assert.ok(!/youtube.com\/@decider/.test(yt) && !/insecure/.test(yt));
  const ig = withCrossPromo('instagram_reels', 'desc', promo); assert.match(ig, /YouTube: https:\/\/youtube.com\/@decider/); assert.ok(!/instagram.com/.test(ig));
  assert.equal(withCrossPromo('youtube_shorts', 'desc', undefined), 'desc'); assert.equal(withCrossPromo('pinterest', 'desc', promo), 'desc');
  assert.equal(withCrossPromo('youtube_shorts', yt, promo), yt, 'idempotent');
});
