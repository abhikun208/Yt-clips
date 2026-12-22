import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { reframeParts, layoutFor } from '../src/edit/filters.ts';

const hasFf = spawnSync('ffmpeg', ['-version']).status === 0;
const OW = 1080, OH = 1920;

// Phone symptom: "head cut at the top in split-screen". A tall-ish cam box (aspect < panel aspect) is scaled to the panel width and the extra height was cropped
// from the CENTRE, so a head that starts near the top of the box lost its top. Head-room guard = crop biased to the top.
test('facecam panel keeps head-room: a head starting 8% below the top of a tall cam box is not cut', { skip: !hasFf }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ytc-test-hr-'));
  try {
    const cam = { x: 0, y: 0, w: 0.15, h: 0.3 }; // 192x216 px in a 1280x720 source (aspect 0.89)
    const src = join(dir, 's.mp4'); const c = { x: 0, y: 0, w: 192, h: 216 };
    const vf = `format=yuv420p,drawbox=x=0:y=0:w=${c.w}:h=${c.h}:color=0x1e1928:t=fill,drawbox=x=${Math.round(c.w * 0.3)}:y=${Math.round(c.h * 0.08)}:w=${Math.round(c.w * 0.4)}:h=${Math.round(c.h * 0.5)}:color=0xcd9678:t=fill`;
    let r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x303030:s=1280x720:r=10:d=2', '-vf', vf, '-pix_fmt', 'yuv420p', src]); assert.equal(r.status, 0, String(r.stderr));
    const o = { inW: 1280, inH: 720, outW: OW, outH: OH, reframe: 'facecam_top' as const, facecam: cam }; const pl = layoutFor(o)!;
    const fc = reframeParts(o).parts.join(';').replace(/\[base\]$/, '[v]'); const out = join(dir, 'o.rgb');
    r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-filter_complex', fc, '-map', '[v]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', out]); assert.equal(r.status, 0, String(r.stderr));
    const b = readFileSync(out); const px = (x: number, y: number) => [b[(y * OW + x) * 3]!, b[(y * OW + x) * 3 + 1]!, b[(y * OW + x) * 3 + 2]!];
    const skin = (p: number[]) => Math.abs(p[0]! - 205) < 30 && Math.abs(p[1]! - 150) < 30 && Math.abs(p[2]! - 120) < 30;
    const x = Math.round(OW / 2); const top = pl.camY! + pl.camBox! + 3; // first rows inside the cam panel
    assert.ok(!skin(px(x, top)), 'the top rows of the cam panel must still be background (head not cut)');
    let first = -1; for (let y = top; y < top + 400; y++) if (skin(px(x, y))) { first = y - top; break; }
    assert.ok(first >= 12, `head must start with some head-room, got ${first}px`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
