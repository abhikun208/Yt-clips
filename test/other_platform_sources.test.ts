import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYoutubeUrl } from '../src/sources/youtube.ts';

test('single video links of other platforms are accepted as web videos', () => {
  for (const u of ['https://www.instagram.com/reel/Cabc123/', 'https://www.tiktok.com/@user/video/7300000000000000000', 'https://x.com/user/status/1700000000000000000', 'https://www.facebook.com/watch/?v=123456', 'https://www.reddit.com/r/x/comments/abc/t/']) {
    const r = parseYoutubeUrl(u); assert.equal(r.kind, 'video'); assert.equal(r.web, true);
  }
});
test('unknown hosts, http and bare home pages stay rejected', () => {
  assert.throws(() => parseYoutubeUrl('https://evil.example.com/v/1'));
  assert.throws(() => parseYoutubeUrl('http://www.instagram.com/reel/abc/'));
  assert.throws(() => parseYoutubeUrl('https://www.tiktok.com/'));
});
