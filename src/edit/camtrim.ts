import { spawnSync } from 'node:child_process';

/** result shape shared by the camera finders / AI vision (the old corner + floating finders were deleted in r157; only camrect.ts finds cameras now) */
export interface FacecamGuess { zone: 'tl' | 'tr' | 'bl' | 'br' | null; confidence: number; rect: { x: number; y: number; w: number; h: number } | null; scores: Record<string, number>; frames: number; note?: string; hint?: unknown }

/** The detected box often includes the streamer's own cam FRAME (white/grey strip). Panel on top would show that strip as a double border, so shave it off: look at one frame of the box, and from each side that is not a screen edge drop uniform bright lines (cap 8 % per side). Any failure -> box unchanged. */
export function trimCamBorder(path: string, atSec: number, r: { x: number; y: number; w: number; h: number }, cap = 0.08): { x: number; y: number; w: number; h: number } {
  try {
    const W = 320, H = Math.max(24, Math.round(W * (r.h / r.w) * (16 / 9)));
    const p = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', path], { encoding: 'utf8', timeout: 15_000 }); const [iw, ih] = String(p.stdout).trim().split(',').map(Number); if (!iw || !ih) return r;
    const w = Math.round(W), h = Math.round(W * (r.h * ih) / (r.w * iw));
    const o = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, atSec)), '-i', path, '-frames:v', '1', '-vf', `crop=iw*${r.w.toFixed(5)}:ih*${r.h.toFixed(5)}:iw*${r.x.toFixed(5)}:ih*${r.y.toFixed(5)},scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 8 * 1024 * 1024, timeout: 20_000 });
    if (o.status !== 0 || !o.stdout || o.stdout.length < w * h) return r; const g = o.stdout; void H;
    const line = (horiz: boolean, i: number): boolean => { const n = horiz ? w : h; let s = 0, s2 = 0; for (let k = 0; k < n; k++) { const v = horiz ? g[i * w + k]! : g[k * w + i]!; s += v; s2 += v * v; } const m = s / n, sd = Math.sqrt(Math.max(0, s2 / n - m * m)); return m >= 150 && sd <= 16; };
    const run = (horiz: boolean, fromEnd: boolean): number => { const n = horiz ? h : w, max = Math.floor(n * cap); let k = 0; while (k < max && line(horiz, fromEnd ? n - 1 - k : k)) k++; return k ? Math.min(max, k + 1) / n : 0; };
    const touchL = false, touchT = false, touchR = false, touchB = false;
    const t = run(true, false) * (touchT ? 0 : 1), b = run(true, true) * (touchB ? 0 : 1), l = run(false, false) * (touchL ? 0 : 1), rr = run(false, true) * (touchR ? 0 : 1);
    const mg = 0.025; const nx = r.x + (l + mg) * r.w, ny = r.y + (t + mg) * r.h, nw = r.w * (1 - l - rr - 2 * mg), nh = r.h * (1 - t - b - 2 * mg);
    return nw > 0.05 && nh > 0.05 ? { x: nx, y: ny, w: nw, h: nh } : r;
  } catch { return r; }
}
