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
