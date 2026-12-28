import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rectInside } from '../src/edit/camrect.ts';

test('Schedule save: posts per day = number of posting hours the owner set (6 hours -> 6 posts, 10 -> 10), all platforms', () => {
  const h = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
  assert.match(h, /perDayCap:Math\.min\(20,hours\.length\|\|Number\(g\('perDayCap'\)\)\)/);
});
test('rectInside: an inner part of the camera is recognised (window re-detect must not shrink the cam)', () => {
  const cam = { x: 0, y: 0.66, w: 0.33, h: 0.34 };
  assert.ok(rectInside({ x: 0.02, y: 0.8, w: 0.2, h: 0.19 }, cam) > 0.95);
  assert.ok(rectInside({ x: 0.7, y: 0.1, w: 0.2, h: 0.2 }, cam) < 0.05);
});

test('Routing matrix offers EVERY routable platform (TikTok, X, Pinterest ... not only YT/IG/FB) - owner: route dala par kaam nahi', () => {
  const h = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
  assert.match(h, /const secs=\[\.\.\.new Set\(\['youtube_shorts','instagram_reels','facebook_reels','tiktok','x','pinterest'/);
  assert.match(h, /r158: EVERY account platform can be routed/);
});
