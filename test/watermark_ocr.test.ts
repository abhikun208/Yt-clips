import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findWatermarks, parseTsv, type OcrFrame } from '../src/edit/rightscheck.ts';

const w = (text: string, x: number, y: number, conf = 90) => ({ text, conf, x, y, w: 80, h: 20 });
const fr = (t: number, words: ReturnType<typeof w>[]): OcrFrame => ({ t, width: 1000, height: 500, words });

test('game HUD text is never a watermark (was: any 6-49 char text in 2 frames = REJECT)', () => {
  const hud = (t: number) => fr(t, [w('Objective', 450, 20), w('BACK', 900, 430), w('FFWS', 200, 60), w('GLOBAL', 260, 60), w('FINALS', 320, 60), w('ammo', 700, 450), w('Spectating', 800, 300)]);
  const r = findWatermarks([0, 1, 2, 3, 4, 5].map(hud)); assert.equal(r.detected, false); assert.equal(r.confidence, 0);
});
test('a stranger\'s @handle that stays in one spot IS a watermark; the same text moving around is not', () => {
  const still = [0, 1, 2, 3, 4, 5].map((t) => fr(t, [w('@SomeStreamer', 800, 450)])); const r = findWatermarks(still);
  assert.equal(r.detected, true); assert.equal(r.text, '@somestreamer'); assert.ok(r.confidence > 0.9);
  const moving = [0, 1, 2, 3].map((t) => fr(t, [w('@SomeStreamer', 100 + t * 200, 100 + t * 90)])); assert.equal(findWatermarks(moving).detected, false);
});
test('the owner\'s own / authorised channel name is not flagged; low-confidence OCR noise is ignored', () => {
  const own = [0, 1, 2, 3].map((t) => fr(t, [w('@TotalGaming', 800, 450)])); assert.equal(findWatermarks(own, ['Total Gaming']).detected, false);
  const noisy = [0, 1, 2, 3].map((t) => fr(t, [w('@xyzabc', 800, 450, 30)])); assert.equal(findWatermarks(noisy).detected, false);
});
test('parseTsv reads word boxes and the page size', () => {
  const tsv = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n1\t1\t0\t0\t0\t0\t0\t0\t1500\t800\t-1\t\n5\t1\t1\t1\t1\t1\t10\t20\t30\t12\t88\t@abcd\n';
  const p = parseTsv(tsv); assert.equal(p.width, 1500); assert.equal(p.words[0]!.text, '@abcd'); assert.equal(p.words[0]!.conf, 88);
});
