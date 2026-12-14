import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBlackRect, QW, QH } from '../src/edit/blackrect.ts';

// bright noisy "game" frame (changes every frame), optional solid black box, optional bars touching the edge
function frame(seed: number, o: { box?: [number, number, number, number]; bars?: boolean; dark?: boolean } = {}): Uint8Array {
  const g = new Uint8Array(QW * QH); let s = seed * 7919 + 13; const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  for (let i = 0; i < g.length; i++) g[i] = o.dark ? 4 + rnd() * 20 : 70 + rnd() * 150;
  if (o.bars) { for (let y = 0; y < 30; y++) for (let x = 0; x < QW; x++) g[y * QW + x] = 0; for (let y = QH - 40; y < QH; y++) for (let x = 0; x < QW; x++) g[y * QW + x] = 2; }
  if (o.box) { const [x0, y0, w, h] = o.box; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) g[y * QW + x] = 1; }
  return g;
}
const seq = (o: Parameters<typeof frame>[1]) => [1, 2, 3, 4, 5, 6].map((i) => frame(i, o));

test('a stable solid black box inside the picture is found (position within a pixel or two)', () => {
  const r = findBlackRect(seq({ box: [40, 100, 50, 50] }))!; assert.ok(r, 'found'); assert.ok(Math.abs(r.x - 40 / QW) < 0.03 && Math.abs(r.y - 100 / QH) < 0.03 && r.frames === 6);
  assert.ok(findBlackRect(seq({ box: [40, 100, 50, 50], bars: true })), 'still found next to legitimate bars');
});
test('NOT flagged: letterbox/caption bars (touch the edge), a dark scene, a moving box, a tiny box', () => {
  assert.equal(findBlackRect(seq({ bars: true })), null, 'edge bars are legitimate');
  assert.equal(findBlackRect(seq({ dark: true })), null, 'a dark game scene is not a rectangle');
  const moving = [0, 1, 2, 3, 4, 5].map((i) => frame(i, { box: [10 + i * 15, 60 + i * 20, 50, 50] })); assert.equal(findBlackRect(moving), null, 'moving dark patch');
  assert.equal(findBlackRect(seq({ box: [40, 100, 12, 12] })), null, 'tiny');
});
test('QC wiring: qcClip reports black_rectangle for a real rendered file with a stable box', async () => {
  const { spawnSync } = await import('node:child_process'); const { join } = await import('node:path'); const { tmpDir } = await import('./helpers.ts'); const { qcClip } = await import('../src/edit/qc.ts');
  const d = tmpDir(); const f = join(d, 'b.mp4');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30', '-vf', 'drawbox=x=300:y=700:w=450:h=450:color=black@1:t=fill', '-t', '5', '-pix_fmt', 'yuv420p', f]);
  const q = await qcClip(f, { width: 1080, height: 1920, duration: 5, requireAudio: false });
  assert.equal(q.checks.black_rectangle?.ok, false, JSON.stringify(q.checks.black_rectangle)); assert.ok(q.failures.some((x) => x.startsWith('black_rectangle')));
  const clean = join(d, 'c.mp4'); spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30', '-t', '5', '-pix_fmt', 'yuv420p', clean]);
  assert.equal((await qcClip(clean, { width: 1080, height: 1920, duration: 5, requireAudio: false })).checks.black_rectangle?.ok, true);
});
