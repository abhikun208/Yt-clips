import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../src/db.ts';
import { ingestLocal } from '../src/sources/local.ts';
import { analyzeVideo } from '../src/analysis/analyzer.ts';
import { renderCandidate } from '../src/edit/render.ts';
import { testConfig, tmpDir } from './helpers.ts';

// RAW 16:9 footage (not a pre-edited clip): busy moving gameplay + a bordered live camera whose place CHANGES during the video.
const W = 640, H = 360, CWD = 130, CHT = 92;
const POS: Record<string, string> = { tl: '10:8', br: 'W-w-10:H-h-8', tr: 'W-w-10:8', none: '' };
function raw(dir: string, name: string, segs: string[], segSec = 14): string {
  const out = join(dir, name), total = segs.length * segSec;
  const cam = `color=c=0x1c1c28:s=${CWD}x${CHT}:r=25,drawbox=x=0:y=0:w=${CWD}:h=${CHT}:color=0x30d0c0:t=3[cb];color=c=0xd9a07a:s=48x62:r=25[hd];[cb][hd]overlay=x='38+30*sin(t*4)':y='14+10*sin(t*5)':eval=frame[cam]`;
  const used = segs.map((p, i) => (POS[p] ? i : -1)).filter((i) => i >= 0); let chain = `testsrc2=s=${W}x${H}:r=25,hue=h=t*40[g0]${used.length ? `;${cam};[cam]split=${used.length}${used.map((i) => `[c${i}]`).join('')}` : ''}`; let last = 'g0';
  segs.forEach((p, i) => { if (!POS[p]) return; chain += `;[${last}][c${i}]overlay=${POS[p]}:enable='between(t,${i * segSec},${(i + 1) * segSec})'[g${i + 1}]`; last = `g${i + 1}`; });
  const au = `aevalsrc=0.5*sin(2*PI*220*t)*(1+sin(2*PI*3*t))/2:s=44100:d=${total}`;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', au, '-filter_complex', chain, '-map', `[${last}]`, '-map', '0:a', '-t', String(total), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); return out;
}
const small = { clip: { minSec: 5, maxSec: 12, targetSec: 8, maxClipsPerVideo: 3, minScore: 0.1 }, edit: { width: 270, height: 480, preset: 'ultrafast', reframe: 'auto' } };
async function renderWindow(src: string, start: number, end: number): Promise<{ det: { zone: string | null; rect: { x: number; y: number; w: number; h: number } | null; centralIgnored?: boolean; uncertain?: string } | null; reframe: string; review: string | null }> {
  const cfg = testConfig(small); const s = new Store(cfg.dbPath); const r = await ingestLocal(s, cfg, src); await analyzeVideo(s, cfg, r.videoId, { whole: false } as never);
  const cand = s.get<{ id: number }>('SELECT id FROM candidates ORDER BY score DESC'); assert.ok(cand, 'analysis produced a moment');
  s.exec('UPDATE candidates SET start_sec=?, end_sec=? WHERE id=?', start, end, cand!.id); // aim the clip at the scene under test
  const out = await renderCandidate(s, cfg, cand!.id, { title: 'T', zoom: false, glow: false, jumpCuts: false, speedRamp: false });
  const row = s.get<{ manifest_path: string; review_note: string | null }>('SELECT manifest_path, review_note FROM clips WHERE id=?', out.clipId)!; const man = JSON.parse(readFileSync(row.manifest_path, 'utf8')) as { detection?: never; treatments?: { dimension: string; detail: string }[] };
  const t = (man.treatments ?? []).find((x) => x.dimension === 'reframe_9x16'); s.close?.();
  return { det: (man as { detection: never }).detection ?? null, reframe: t?.detail ?? '', review: row.review_note };
}

test('RAW footage: camera that MOVES during the video is tracked per clip window (tl then br)', { timeout: 280_000 }, async () => {
  const src = raw(tmpDir(), 'move.mp4', ['tl', 'br']);
  const a = await renderWindow(src, 2, 12); assert.ok(a.det?.rect, `window 1 sees the cam: ${JSON.stringify(a.det)}`); assert.ok(a.det!.rect!.x < 0.2 && a.det!.rect!.y < 0.25, `window 1 cam top-left: ${JSON.stringify(a.det!.rect)}`);
  const b = await renderWindow(src, 16, 26); assert.ok(b.det?.rect, `window 2 sees the cam: ${JSON.stringify(b.det)}`); assert.ok(b.det!.rect!.x > 0.6 && b.det!.rect!.y > 0.6, `window 2 cam bottom-right: ${JSON.stringify(b.det!.rect)}`);
});

test('RAW footage: camera that VANISHES gives a no-cam layout (no empty cam box)', { timeout: 280_000 }, async () => {
  const src = raw(tmpDir(), 'vanish.mp4', ['tl', 'none']);
  const b = await renderWindow(src, 16, 26); assert.equal(b.det?.rect ?? null, null, `no cam box in the cam-less scene: ${JSON.stringify(b.det)}`); assert.doesNotMatch(b.reframe, /facecam top/i);
});

test('RAW footage: no camera anywhere -> plain gameplay layout, nothing held', { timeout: 280_000 }, async () => {
  const b = await renderWindow(raw(tmpDir(), 'nocam.mp4', ['none', 'none']), 3, 13); assert.equal(b.det?.rect ?? null, null); assert.doesNotMatch(String(b.review ?? ''), /CAM_HOLD/);
});
