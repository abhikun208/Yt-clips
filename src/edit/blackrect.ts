import { spawnSync } from 'node:child_process';

/**
 * Final-output QC for the "black box on the character" bug: a solid, near-black, axis-aligned rectangle that sits INSIDE the picture (touches no frame edge),
 * keeps the same place in most sampled frames and is big enough to matter. Letterbox / caption bars touch an edge and a dark game scene is neither
 * rectangular nor stable, so neither is flagged. Pure core over gray frames; ffmpeg only samples.
 */
export const QW = 135, QH = 240;
export interface BlackRect { x: number; y: number; w: number; h: number; frames: number; of: number }
const DARK = 14;

function close(m: Uint8Array): Uint8Array {
  const pass = (src: Uint8Array, want: number): Uint8Array => { const o = new Uint8Array(src.length); for (let y = 0; y < QH; y++) for (let x = 0; x < QW; x++) { let all = want === 1 ? 0 : 1; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; const v = xx < 0 || yy < 0 || xx >= QW || yy >= QH ? (want === 1 ? 0 : 1) : src[yy * QW + xx]!; if (want === 1 ? v : !v) { all = want === 1 ? 1 : 0; } } o[y * QW + x] = all; } return o; };
  let r: Uint8Array = m; for (let k = 0; k < 2; k++) r = pass(r, 1); for (let k = 0; k < 2; k++) r = pass(r, 0); return r; // dilate x2 then erode x2
}
function ringLight(dark: Uint8Array, x0: number, y0: number, x1: number, y1: number): boolean {
  let n = 0, light = 0; for (let y = y0 - 3; y <= y1 + 3; y++) for (let x = x0 - 3; x <= x1 + 3; x++) { if (x >= x0 - 1 && x <= x1 + 1 && y >= y0 - 1 && y <= y1 + 1) continue; if (x < 0 || y < 0 || x >= QW || y >= QH) continue; n++; if (!dark[y * QW + x]) light++; }
  return n > 0 && light / n >= 0.8;
}
function rectsOf(g: Uint8Array): { x0: number; y0: number; x1: number; y1: number }[] {
  let dark: Uint8Array = new Uint8Array(QW * QH); for (let i = 0; i < dark.length; i++) dark[i] = g[i]! < DARK ? 1 : 0;
  dark = close(dark); // a mask box rarely stays perfectly black (a bright speck/cursor/edge anti-aliasing): close small holes before judging "filled"

  const seen = new Uint8Array(QW * QH); const out: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let i = 0; i < dark.length; i++) {
    if (!dark[i] || seen[i]) continue; const st = [i]; seen[i] = 1; let n = 0, x0 = QW, y0 = QH, x1 = 0, y1 = 0;
    while (st.length) { const p = st.pop()!; const px = p % QW, py = (p / QW) | 0; n++; if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; for (const q of [p - 1, p + 1, p - QW, p + QW]) if (q >= 0 && q < dark.length && dark[q] && !seen[q] && Math.abs((q % QW) - px) <= 1) { seen[q] = 1; st.push(q); } }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w * h < QW * QH * 0.03 || n < w * h * 0.93) continue; // big enough, and a FILLED rectangle (not a dark scene)
    if (!ringLight(dark, x0, y0, x1, y1)) continue; // the box must be surrounded by picture, not be a part of a larger dark area
    if (x0 <= 1 || y0 <= 1 || x1 >= QW - 2 || y1 >= QH - 2) continue; // touches the picture edge = bar / letterbox, legitimate
    out.push({ x0, y0, x1, y1 });
  }
  return out;
}
const iou = (a: { x0: number; y0: number; x1: number; y1: number }, b: { x0: number; y0: number; x1: number; y1: number }): number => { const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1), iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1), i = ix * iy; const ar = (r: typeof a) => (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1); return i / (ar(a) + ar(b) - i); };

/** gray frames (QW*QH) -> the stable interior black rectangle, or null. Needs >= 70 % of the frames to carry it at the same place. */
export function findBlackRect(frames: Uint8Array[]): BlackRect | null {
  if (frames.length < 3) return null; const per = frames.map(rectsOf);
  let best: BlackRect | null = null;
  for (const a of per.flat()) { const hit = per.filter((rs) => rs.some((b) => iou(a, b) >= 0.8)).length; if (hit / frames.length >= 0.7 && (!best || hit > best.frames)) best = { x: a.x0 / QW, y: a.y0 / QH, w: (a.x1 - a.x0 + 1) / QW, h: (a.y1 - a.y0 + 1) / QH, frames: hit, of: frames.length }; }
  return best;
}
export function sampleGray(path: string, duration: number, n = 6): Uint8Array[] {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, duration * 0.1)), '-t', String(Math.max(1, duration * 0.8)), '-i', path, '-an', '-vf', `fps=${(n / Math.max(1, duration * 0.8)).toFixed(4)},scale=${QW}:${QH}:flags=area,format=gray`, '-f', 'rawvideo', '-frames:v', String(n), '-'], { maxBuffer: 16 * 1024 * 1024, timeout: 60_000 });
  const sz = QW * QH, out: Uint8Array[] = []; if (r.status !== 0 || !r.stdout?.length) return out; for (let o = 0; o + sz <= r.stdout.length; o += sz) out.push(new Uint8Array(r.stdout.subarray(o, o + sz))); return out;
}
