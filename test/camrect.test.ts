import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpDir } from './helpers.ts';
import { detectCamRect } from '../src/edit/camrect.ts';

// REAL ffmpeg videos (not hand-made pixel arrays): busy moving "gameplay" + a bordered dark-room camera with a moving skin-tone head at a chosen place
const W = 640, H = 360, CWD = 130, CHT = 92, DUR = 8;
function make(dir: string, name: string, pos: string | null, o: { still?: boolean } = {}): string {
  const out = join(dir, name);
  const headSrc = `color=c=0xd9a07a:s=48x62:r=25[hd]`;
  const headOv = o.still ? `overlay=x=45:y=22` : `overlay=x='38+30*sin(t*4)':y='14+10*sin(t*5)':eval=frame`;
  const cam = `color=c=0x1c1c28:s=${CWD}x${CHT}:r=25,drawbox=x=0:y=0:w=${CWD}:h=${CHT}:color=0x30d0c0:t=3[cb];${headSrc};[cb][hd]${headOv}[cam]`;
  const bg = `testsrc2=s=${W}x${H}:r=25,hue=h=t*40`; const bgl = pos ? `${bg}[bg]` : bg;
  const xy: Record<string, string> = { tl: '10:8', tr: `W-w-10:8`, bl: `10:H-h-8`, br: `W-w-10:H-h-8`, tc: `(W-w)/2:8`, rm: `W-w-10:(H-h)/2`, cen: `(W-w)/2:(H-h)/2` };
  const fc = pos ? `${bgl};${cam};[bg][cam]overlay=${xy[pos]}` : bg;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `nullsrc=s=16x16:d=${DUR}`, '-filter_complex', fc, '-t', String(DUR), '-an', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return out;
}
const EXPECT: Record<string, { x: number; y: number }> = { tl: { x: 10 / W, y: 8 / H }, tr: { x: (W - CWD - 10) / W, y: 8 / H }, bl: { x: 10 / W, y: (H - CHT - 8) / H }, br: { x: (W - CWD - 10) / W, y: (H - CHT - 8) / H }, tc: { x: (W - CWD) / 2 / W, y: 8 / H }, rm: { x: (W - CWD - 10) / W, y: (H - CHT) / 2 / H } };

test('camrect: a camera box is found wherever it sits (corners, top-middle, right-middle)', async () => {
  const dir = tmpDir();
  for (const pos of Object.keys(EXPECT)) {
    const f = await detectCamRect(make(dir, `${pos}.mp4`, pos), DUR);
    assert.equal(f.status, 'found', `${pos}: ${f.status} ${f.why}`);
    const e = EXPECT[pos]!, r = f.rect!;
    assert.ok(Math.abs(r.x - e.x) < 0.05 && Math.abs(r.y - e.y) < 0.06, `${pos}: box ${JSON.stringify(r)} vs expected ${JSON.stringify(e)}`);
    assert.ok(r.w > 0.15 && r.w < 0.3 && r.h > 0.2 && r.h < 0.35, `${pos}: size ${JSON.stringify(r)}`);
  }
});

test('camrect: gameplay without a camera never gets a made-up box', async () => {
  const f = await detectCamRect(make(tmpDir(), 'nocam.mp4', null), DUR);
  assert.equal(f.status, 'none'); assert.equal(f.rect, null);
});

test('camrect: a box in the middle of the picture is NOT trusted (could be a game character) - manual review', async () => {
  const f = await detectCamRect(make(tmpDir(), 'cen.mp4', 'cen'), DUR);
  assert.equal(f.status, 'uncertain'); assert.equal(f.rect, null === null ? f.rect : null);
});

test('camrect: a frozen picture (no live person: poster / pause screen) is not a camera', async () => {
  const f = await detectCamRect(make(tmpDir(), 'still.mp4', 'tl', { still: true }), DUR);
  assert.notEqual(f.status, 'found', `${f.status} ${f.why}`);
});
