import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeMeta } from '../src/seo/platformmeta.ts';

const i = { title: 'Last zone clutch moment #Shorts', description: 'Free Fire ka last zone clutch. #freefire', hashtags: ['#Shorts', '#freefire', '#clutch'], keywords: ['last zone', 'clutch'], language: 'hinglish', transcript: 'Bhai last zone mein akela bacha tha. Phir maine ek shot mein teen kill kiye.' };
test('r162: every platform gets its own package; YT/IG/TikTok/X carry an engagement prompt; limits respected', () => {
  for (const p of ['youtube_shorts', 'instagram_reels', 'facebook_reels', 'tiktok', 'pinterest', 'x', 'threads', 'linkedin', 'snapchat', 'reddit']) {
    const n = nativeMeta(p, i); assert.ok(n.title.length > 3 && n.title.length <= 300, p + ' title'); assert.ok(n.description.length > 3, p + ' description');
  }
  assert.match(nativeMeta('youtube_shorts', i).description, /Subscribe karo/); assert.match(nativeMeta('instagram_reels', i).description, /Follow karo/);
  assert.match(nativeMeta('tiktok', i).description, /comment/i); assert.ok(nativeMeta('x', i).description.length <= 280, 'X limit');
  assert.ok(nativeMeta('youtube_shorts', i).description.match(/#\w+/g)!.length <= 5, 'YT hashtags stay <= 5');
  assert.notEqual(nativeMeta('youtube_shorts', i).description, nativeMeta('instagram_reels', i).description);
  assert.match(nativeMeta('youtube_shorts', { ...i, language: 'en' }).description, /Subscribe$|Subscribe\n/);
});
