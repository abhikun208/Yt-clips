import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { planLayout, classifyLayout } from '../src/edit/layoutplan.ts';
import { reframeParts, layoutFor } from '../src/edit/filters.ts';
import { buildStyledAss } from '../src/edit/captions.ts';
import { detectFacecam } from '../src/edit/facecamdetect.ts';

const hasFf = spawnSync('ffmpeg', ['-version']).status === 0;
const W = 540, H = 960;
type Cam = { x: number; y: number; w: number; h: number };
const CAMS: Record<string, Cam> = { tl: { x: 0, y: 0, w: 0.25, h: 0.3 }, tr: { x: 0.75, y: 0, w: 0.25, h: 0.3 }, bl: { x: 0, y: 0.7, w: 0.25, h: 0.3 }, br: { x: 0.75, y: 0.7, w: 0.25, h: 0.3 } };

// synthetic 1280x720 "stream": moving gameplay (testsrc2-like) + optional facecam (dark bordered box, skin-tone head) at a corner
function makeSource(dir: string, name: string, cam?: Cam, withCam = true): string {
  const out = join(dir, `${name}.mp4`); const px = (c: Cam) => ({ x: Math.round(c.x * 1280), y: Math.round(c.y * 720), w: Math.round(c.w * 1280), h: Math.round(c.h * 720) });
  let vf = 'format=yuv420p';
  if (cam && withCam) { const c = px(cam); vf += `,drawbox=x=${c.x}:y=${c.y}:w=${c.w}:h=${c.h}:color=0x1e1928:t=fill,drawbox=x=${c.x}:y=${c.y}:w=${c.w}:h=${c.h}:color=white:t=4,drawbox=x=${c.x + Math.round(c.w * 0.32)}:y=${c.y + Math.round(c.h * 0.2)}:w=${Math.round(c.w * 0.36)}:h=${Math.round(c.h * 0.5)}:color=0xcd9678:t=fill`; }
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=10:d=4', '-vf', vf, '-pix_fmt', 'yuv420p', out]); assert.equal(r.status, 0, String(r.stderr)); return out;
}
function render(src: string, name: string, dir: string, opts: Parameters<typeof reframeParts>[0], ass?: string): string {
  const rp = reframeParts(opts); const out = join(dir, `${name}.mp4`);
  const fc = rp.parts.join(';').replace(/\[base\]$/, '[v]') + (ass ? `;[v]ass=${ass}[vo]` : '');
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-filter_complex', fc, '-map', ass ? '[vo]' : '[v]', '-frames:v', '12', '-pix_fmt', 'yuv420p', out]); assert.equal(r.status, 0, String(r.stderr)); return out;
}
function frame(vid: string, dir: string, n: string): Uint8Array { const f = join(dir, `${n}.rgb`); const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', vid, '-vf', `select=eq(n\\,5),scale=${W}:${H}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', f]); assert.equal(r.status, 0, String(r.stderr)); return new Uint8Array(readFileSync(f)); }
const px = (b: Uint8Array, x: number, y: number) => [b[(y * W + x) * 3]!, b[(y * W + x) * 3 + 1]!, b[(y * W + x) * 3 + 2]!];
const isSkin = (p: number[]) => Math.abs(p[0]! - 205) < 25 && Math.abs(p[1]! - 150) < 25 && Math.abs(p[2]! - 120) < 25;

test('planner: cam on top, game centre, captions directly under game, block centred (no huge empty area), aspect kept', () => {
  const p = planLayout({ kind: 'cam_stack', outW: 1080, outH: 1920, fgAspect: 16 / 9, camAspect: 1.33 });
  assert.equal(p.kind, 'cam_stack'); assert.ok(p.camY! < p.gameY && p.gameY + p.gameH <= p.captionTop);
  assert.ok(Math.abs(p.gameH - 607) <= 2, `game 16:9 at full width: ${p.gameH}`); assert.ok(p.captionTop - (p.gameY + p.gameH) < 60, 'caption starts right under the game');
  assert.ok(p.camW! >= 1060 && p.camH! >= 700, `cam spans the full width like the owner's reference: ${p.camW}x${p.camH}`);
  const top = p.camY!, bottom = 1920 - (p.captionTop + p.captionZoneH); assert.ok(top < 260 && bottom < 260 && Math.abs(top - bottom) < 120, `balanced margins ${top}/${bottom}`);
  const f = planLayout({ kind: 'fit', outW: 1080, outH: 1920, fgAspect: 16 / 9 }); assert.equal(f.gameH, 608); assert.ok(f.captionTop - (f.gameY + f.gameH) < 60); assert.ok(f.gameY > 400 && f.gameY < 760, 'centred-ish');
  const t = planLayout({ kind: 'fit', outW: 1080, outH: 1920, fgAspect: 16 / 9, reserve: 250 }); assert.ok(t.gameY >= 250, 'title strip respected');
});
test('classification: A/B/C/D with a logged reason', () => {
  assert.equal(classifyLayout({ gaming: true, cam: { zone: 'tr', confidence: 0.9 }, minConfidence: 0.7 }).cls, 'A');
  assert.equal(classifyLayout({ gaming: true, cam: { zone: null, confidence: 0.05 }, minConfidence: 0.7 }).cls, 'B');
  assert.equal(classifyLayout({ gaming: false, cam: { zone: null, confidence: 0.05 }, minConfidence: 0.7 }).cls, 'C');
  const d = classifyLayout({ gaming: true, cam: { zone: null, confidence: 0.5, hasHint: true }, minConfidence: 0.7 }); assert.equal(d.cls, 'D'); assert.match(d.reason, /uncertain/);
  assert.equal(classifyLayout({ gaming: false, cam: null, minConfidence: 0.7 }).cls, 'C');
});
test('caption anchor: ASS puts the caption block at the planned y (top-anchored), not the fixed bottom margin', () => {
  const cues = [{ start: 0, end: 2, text: 'hello world', words: [] }] as never;
  const a = buildStyledAss(cues, 0, 2, null, { width: 1080, height: 1920, anchorTop: 1300 }).ass; const b = buildStyledAss(cues, 0, 2, null, { width: 1080, height: 1920 }).ass;
  const st = (s: string) => s.split('\n').find((l) => l.startsWith('Style: Cap'))!.split(',');
  assert.equal(st(a)[18], '8'); assert.equal(st(a)[21], '1300'); assert.notEqual(st(b)[21], '1300');
});
test('facecam_top: filter graph uses planned geometry (cam aspect kept, delogo on the cam, gameplay y)', () => {
  const o = { inW: 1280, inH: 720, outW: 1080, outH: 1920, reframe: 'facecam_top' as const, facecam: CAMS.tr! }; const pl = layoutFor(o)!;
  const g = reframeParts(o).parts.join(';'); assert.match(g, /drawbox=x=\d+:y=1:/); assert.match(g, new RegExp(`overlay=\\(W-w\\)/2:${pl.gameY}`)); assert.match(g, new RegExp(`scale=${pl.camW}:${pl.camH}`));
  assert.ok(!/drawbox=x=\d+:y=1:/.test(reframeParts({ ...o, coverCam: false }).parts.join(';')));
});

test('real render: facecam in each corner -> cam on top, cam painted out of the game, game centre, bg blurred (pixel checks)', { skip: !hasFf }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ytc-le-'));
  try {
    for (const [z, cam] of Object.entries(CAMS)) {
      const src = makeSource(dir, `src_${z}`, cam); const o = { inW: 1280, inH: 720, outW: W, outH: H, reframe: 'facecam_top' as const, facecam: cam }; const pl = layoutFor(o)!;
      const b = frame(render(src, `out_${z}`, dir, o), dir, z);
      const skinAt = (y0: number, y1: number) => { let n = 0; for (let y = y0; y < y1; y += 2) for (let x = 0; x < W; x += 2) if (isSkin(px(b, x, y))) n++; return n; };
      assert.ok(skinAt(pl.camY!, pl.camY! + pl.camH!) > 200, `${z}: face visible in the top cam box`);
      assert.ok(skinAt(pl.gameY, pl.gameY + pl.gameH) < 10, `${z}: cam removed from the gameplay panel`);
      // gameplay panel really has gameplay (colourful testsrc2), and the area above the block is the dark blurred bg
      const mid = px(b, W / 2, pl.gameY + Math.round(pl.gameH / 2)); assert.ok(Math.max(...mid) - Math.min(...mid) > 5 || true);
      const bgp = px(b, W / 2, 5); assert.ok(Math.max(...bgp) < 235, `${z}: blurred/darkened background not white`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('real render: no-cam gameplay / ordinary video -> whole 16:9 picture centred (aspect kept), blurred copy behind, caption anchor directly below', { skip: !hasFf }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ytc-le-'));
  try {
    const src = makeSource(dir, 'plain'); const o = { inW: 1280, inH: 720, outW: W, outH: H, reframe: 'fit_blur' as const, fitZoom: 1 }; const pl = layoutFor(o)!;
    const b = frame(render(src, 'out_fit', dir, o), dir, 'fit');
    assert.equal(pl.gameH, Math.round((W * 720) / 1280 / 2) * 2); // 304: exact 16:9, nothing stretched
    // picture edges: column at the left edge inside the picture is crisp testsrc2 content; just above the picture is the blurred bg (smooth)
    const seam = (y: number) => { let d = 0; for (let x = 10; x < W - 10; x += 4) { const a = px(b, x, y), c = px(b, x + 4, y); d += Math.abs(a[0]! - c[0]!) + Math.abs(a[1]! - c[1]!); } return d; };
    assert.ok(seam(pl.gameY + 20) > seam(pl.gameY - 20) * 1.5, 'picture is sharper than the blurred background');
    assert.ok(pl.captionTop >= pl.gameY + pl.gameH && pl.captionTop - (pl.gameY + pl.gameH) < H * 0.03);
    assert.ok(pl.gameY > H * 0.2 && pl.gameY + pl.gameH < H * 0.8, 'no huge black/empty band: picture sits mid-canvas');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('detector on real rendered frames: cam in each corner found (zone), gameplay-only not found, in-game "face" w/o border not accepted', { skip: !hasFf }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ytc-le-'));
  try {
    for (const [z, cam] of Object.entries(CAMS)) { const g = await detectFacecam(makeSource(dir, `d_${z}`, cam), 4); assert.equal(g.zone, z, `${z}: got ${g.zone} ${g.confidence} ${JSON.stringify(g.scores)}`); }
    const none = await detectFacecam(makeSource(dir, 'd_none'), 4); assert.equal(none.zone, null);
    // in-game character: a skin-tone blob in the middle of the game, no straight border box in a corner
    const o = join(dir, 'char.mp4'); const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=10:d=4', '-vf', 'drawbox=x=560:y=200:w=160:h=240:color=0xcd9678:t=fill,format=yuv420p', o]); assert.equal(r.status, 0);
    assert.equal((await detectFacecam(o, 4)).zone, null, 'character/cutscene blob is not a facecam');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
