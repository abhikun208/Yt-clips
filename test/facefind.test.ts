import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findFloatingFacecam, findStableBox, centralBox, FW, FH } from '../src/edit/facefind.ts';

// synthetic frame: moving coloured "gameplay" noise + an optional facecam (dark room, bordered, skin-tone head) at ANY place
function frame(seed: number, cam?: { x: number; y: number; w: number; h: number }): Uint8Array {
  const f = new Uint8Array(FW * FH * 3); let s = seed * 9301 + 49297; const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) { const i = (y * FW + x) * 3; const gx = (x + seed * 17) % 48 < 24 ? 1 : 0; f[i] = 60 + gx * 70 + rnd() * 40; f[i + 1] = 90 + (1 - gx) * 60 + rnd() * 40; f[i + 2] = 140 + rnd() * 60; } // blue/green game, no skin tone
  if (cam) { for (let y = cam.y; y < cam.y + cam.h; y++) for (let x = cam.x; x < cam.x + cam.w; x++) { const i = (y * FW + x) * 3; const border = x < cam.x + 2 || y < cam.y + 2 || x >= cam.x + cam.w - 2 || y >= cam.y + cam.h - 2; f[i] = border ? 240 : 30; f[i + 1] = border ? 240 : 25; f[i + 2] = border ? 240 : 40; }
    const cx = cam.x + cam.w / 2, cy = cam.y + cam.h * 0.45, rx = cam.w * 0.2, ry = cam.h * 0.3; for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1) { const i = (y * FW + x) * 3; f[i] = 205; f[i + 1] = 150; f[i + 2] = 120; } }
  return f;
}
const iou = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => { const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)); return (ix * iy) / (a.w * a.h + b.w * b.h - ix * iy); };

test('facecam is found ANYWHERE (not only in a corner) and the box matches', () => {
  for (const cam of [{ x: 120, y: 16, w: 56, h: 42 }, { x: 8, y: 44, w: 52, h: 40 }, { x: 70, y: 56, w: 50, h: 40 }, { x: 134, y: 60, w: 54, h: 44 }]) { // top-right-inset, mid-left, bottom-middle, bottom-right
    const g = findFloatingFacecam([0, 1, 2, 3, 4, 5, 6, 7].map((i) => frame(i, cam)));
    assert.ok(g.zone && g.rect, `found ${JSON.stringify(cam)} (${g.why})`);
    const want = { x: cam.x / FW, y: cam.y / FH, w: cam.w / FW, h: cam.h / FH }; assert.ok(iou(g.rect!, want) > 0.55, `iou ${iou(g.rect!, want).toFixed(2)} for ${JSON.stringify(cam)} got ${JSON.stringify(g.rect)}`);
  }
});
test('no facecam => none (gameplay only, or the face moves around)', () => {
  assert.equal(findFloatingFacecam([0, 1, 2, 3, 4, 5].map((i) => frame(i))).zone, null);
  const moving = [0, 1, 2, 3, 4, 5].map((i) => frame(i, { x: 10 + i * 25, y: 10 + (i % 2) * 40, w: 50, h: 40 })); assert.equal(findFloatingFacecam(moving).zone, null, 'a face that jumps around is not a fixed cam');
  assert.equal(findFloatingFacecam([frame(1)]).zone, null, 'too few frames');
});

test('border finder: bordered facecam anywhere is found; gameplay-only / moving box is not', () => {
  for (const cam of [{ x: 120, y: 16, w: 56, h: 42 }, { x: 8, y: 44, w: 52, h: 40 }, { x: 70, y: 56, w: 50, h: 40 }]) {
    const g = findStableBox([0, 1, 2, 3, 4, 5, 6, 7].map((i) => frame(i, cam))); assert.ok(g.zone && g.rect, `found ${JSON.stringify(cam)} (${g.why})`);
    assert.ok(iou(g.rect!, { x: cam.x / FW, y: cam.y / FH, w: cam.w / FW, h: cam.h / FH }) > 0.6, `box ${JSON.stringify(g.rect)}`);
  }
  assert.equal(findStableBox([0, 1, 2, 3, 4, 5].map((i) => frame(i))).zone, null);
  assert.equal(findStableBox([0, 1, 2, 3, 4, 5].map((i) => frame(i, { x: 10 + i * 25, y: 10 + (i % 2) * 40, w: 50, h: 40 }))).zone, null, 'a box that moves is not a cam');
});

import { pickFacecam } from '../src/edit/facefind.ts';
test('pickFacecam: weak corner guess loses to the border-box finder, strong corner box wins, nothing found stays nothing', () => {
  const fl = { zone: 'bl', rect: { x: 0.09, y: 0.55, w: 0.28, h: 0.4 }, confidence: 0.77 };
  assert.equal(pickFacecam({ zone: 'bl', note: 'weak edges + face inside the box' }, fl), fl);
  assert.equal(pickFacecam({ zone: null }, fl), fl);
  const strong = { zone: 'tr' }; assert.equal(pickFacecam(strong, fl), strong);
  const none = { zone: null }; assert.equal(pickFacecam(none, { zone: null }), none); assert.equal(pickFacecam(none, null), none);
});

test('a steady "face" in the MIDDLE of the picture (player avatar in a third-person game) is never taken as the facecam', () => {
  const mid = { x: 70, y: 28, w: 50, h: 40 }; // centre ~ (0.49, 0.47)
  assert.equal(centralBox({ x: mid.x / FW, y: mid.y / FH, w: mid.w / FW, h: mid.h / FH }), true);
  const fr = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => frame(i, mid));
  assert.equal(findFloatingFacecam(fr).zone, null, 'steady-face blob in the centre rejected');
  assert.equal(findStableBox(fr).zone, null, 'bordered box in the centre rejected');
  assert.equal(centralBox({ x: 0.7, y: 0.02, w: 0.28, h: 0.33 }), false, 'top-right cam stays valid');
  assert.equal(centralBox({ x: 0.35, y: 0.6, w: 0.3, h: 0.35 }), false, 'bottom-middle cam stays valid');
});
