import { spawnSync } from 'node:child_process';
import type { FacecamGuess } from './facecamdetect.ts';

/**
 * Floating facecam finder (no AI model, ffmpeg only). facecamdetect.ts only looks for a box glued to one of the 4 corners; many streamers put the cam anywhere
 * (e.g. a little way in from the top-right, mid-left). Here a face is a SKIN-TONE blob that stays at the SAME place in most sampled frames (gameplay skin tones move),
 * then the camera rectangle is grown around it and snapped to the strongest straight edges that are stable over time.
 * Result has the same shape as FacecamGuess (zone = nearest corner, only a label; the renderer uses `rect`). Heuristic: tuned on synthetic frames + owner screenshots, other footage UNVERIFIED.
 */
export const FW = 192, FH = 108;
/** A real facecam sits toward an edge/corner. A box whose centre is in the middle of the picture is the player's own character/avatar (third-person games keep it steady at screen centre), never a camera: covering it with black and cropping it to the top is exactly the wrong clip. */
export const centralBox = (r: { x: number; y: number; w: number; h: number }): boolean => { const cx = r.x + r.w / 2, cy = r.y + r.h / 2; return cx > 0.25 && cx < 0.75 && cy > 0.2 && cy < 0.62; };
const isSkin = (r: number, g: number, b: number): boolean => { const Y = 0.299 * r + 0.587 * g + 0.114 * b, cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b; return Y > 45 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > g && r > b; };

/** pure core: RGB frames (FW*FH*3 bytes each) -> facecam anywhere, or zone:null */
export function findFloatingFacecam(frames: Uint8Array[], minConfidence = 0.6): FacecamGuess & { why?: string } {
  const none = (why: string, confidence = 0): FacecamGuess & { why: string } => ({ zone: null, confidence, rect: null, scores: {}, frames: frames.length, why });
  if (frames.length < 4) return none('too few frames');
  const hits = new Float64Array(FW * FH); // fraction of frames in which the pixel is skin
  const grays = frames.map((f) => { const g = new Uint8Array(FW * FH); for (let i = 0; i < FW * FH; i++) { const r = f[i * 3]!, gg = f[i * 3 + 1]!, b = f[i * 3 + 2]!; g[i] = (0.299 * r + 0.587 * gg + 0.114 * b) | 0; if (isSkin(r, gg, b)) hits[i]! += 1 / frames.length; } return g; });
  // steady skin cells (>= 70% of frames), grown into connected components (4-neighbour) after a 3x3 majority smoothing
  const steady = new Uint8Array(FW * FH); for (let y = 1; y < FH - 1; y++) for (let x = 1; x < FW - 1; x++) { let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += hits[(y + dy) * FW + x + dx]! >= 0.7 ? 1 : 0; if (s >= 5) steady[y * FW + x] = 1; }
  const seen = new Uint8Array(FW * FH); const cands: { n: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let i = 0; i < FW * FH; i++) { if (!steady[i] || seen[i]) continue; const st = [i]; seen[i] = 1; let n = 0, x0 = FW, y0 = FH, x1 = 0, y1 = 0; while (st.length) { const p = st.pop()!; const px = p % FW, py = (p / FW) | 0; n++; if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py; for (const q of [p - 1, p + 1, p - FW, p + FW]) if (q >= 0 && q < FW * FH && steady[q] && !seen[q] && Math.abs((q % FW) - px) <= 1) { seen[q] = 1; st.push(q); } } const bw = x1 - x0 + 1, bh = y1 - y0 + 1; if (n >= 40 && n >= bw * bh * 0.35 && bw / bh > 0.45 && bw / bh < 2.2 && bw * bh <= FW * FH * 0.09) cands.push({ n, x0, y0, x1, y1 }); } // a head inside a cam is small; a big skin/orange area is a game character or background
  if (!cands.length) return none('no steady face-sized skin blob');
  const col0 = (x: number, ya: number, yb: number): number => { let s = 0; for (const g of grays) { let e = 0; for (let y = ya; y < yb; y++) e += Math.abs(g[y * FW + Math.min(FW - 1, x + 1)]! - g[y * FW + Math.max(0, x - 1)]!); s += e / Math.max(1, yb - ya); } return s / grays.length; }; void col0;
  let result: (FacecamGuess & { why?: string }) | null = null; for (const best of cands.sort((a, b) => b.n - a.n).slice(0, 4)) { const r = growBox(best); if (r && (!result || r.confidence > result.confidence)) result = r; }
  return result && result.confidence >= minConfidence ? result : none(result ? 'low confidence' : 'implausible camera box', result?.confidence ?? 0);
  function growBox(best: { n: number; x0: number; y0: number; x1: number; y1: number }): (FacecamGuess & { why?: string }) | null {
  const fw = best.x1 - best.x0 + 1, fh = best.y1 - best.y0 + 1;
  // grow to a camera rectangle: a face fills about 40% of the cam width and 55% of its height, sitting in its upper-middle
  const cw = Math.min(FW * 0.6, fw / 0.42), ch = Math.min(FH * 0.7, fh / 0.5); const fcx = (best.x0 + best.x1) / 2, fcy = best.y0 + fh * 0.45;
  let x0 = Math.max(0, fcx - cw / 2), x1 = Math.min(FW, fcx + cw / 2), y0 = Math.max(0, fcy - ch * 0.42), y1 = Math.min(FH, fcy + ch * 0.58);
  // snap each side to the strongest TEMPORALLY STABLE straight edge near the estimate (a cam border / picture edge stays put while gameplay changes)
  const col = (x: number, ya: number, yb: number): number => { let s = 0; for (const g of grays) { let e = 0; for (let y = ya; y < yb; y++) e += Math.abs(g[y * FW + Math.min(FW - 1, x + 1)]! - g[y * FW + Math.max(0, x - 1)]!); s += e / Math.max(1, yb - ya); } return s / grays.length; };
  const row = (y: number, xa: number, xb: number): number => { let s = 0; for (const g of grays) { let e = 0; for (let x = xa; x < xb; x++) e += Math.abs(g[Math.min(FH - 1, y + 1) * FW + x]! - g[Math.max(0, y - 1) * FW + x]!); s += e / Math.max(1, xb - xa); } return s / grays.length; };
  const snap = (v: number, lo: number, hi: number, f: (p: number) => number): number => { let bp = Math.round(v), bs = f(bp) * 1.25; for (let p = Math.max(0, Math.round(lo)); p <= Math.min(Math.round(hi), 400); p++) { const s = f(p); if (s > bs) { bs = s; bp = p; } } return bp; }; // must beat the estimate by 25%
  const ya = Math.floor(y0) + 2, yb = Math.min(FH - 1, Math.floor(y1) - 2), xa = Math.floor(x0) + 2, xb = Math.min(FW - 1, Math.floor(x1) - 2);
  if (yb > ya + 4 && xb > xa + 4) {
    const nx0 = snap(x0, Math.max(1, x0 - 8), Math.min(best.x0 - 2, x0 + 8), (p) => col(p, ya, yb)), nx1 = snap(x1, Math.max(best.x1 + 2, x1 - 8), Math.min(FW - 2, x1 + 8), (p) => col(p, ya, yb));
    const ny0 = snap(y0, Math.max(1, y0 - 8), Math.min(best.y0 - 2, y0 + 8), (p) => row(p, xa, xb)), ny1 = snap(y1, Math.max(best.y1 + 2, y1 - 8), Math.min(FH - 2, y1 + 8), (p) => row(p, xa, xb));
    x0 = nx0; x1 = nx1; y0 = ny0; y1 = ny1;
  }
  const w = x1 - x0, h = y1 - y0; const area = (w * h) / (FW * FH);
  if (area < 0.02 || area > 0.4 || w / h < 0.7 || w / h > 2.4) return null;
  const stab = (() => { let s = 0, c = 0; for (let y = best.y0; y <= best.y1; y++) for (let x = best.x0; x <= best.x1; x++) { s += hits[y * FW + x]!; c++; } return s / Math.max(1, c); })(); // how steadily the face is there (0.7..1)
  const confidence = Math.round(Math.min(1, 0.45 + stab * 0.35 + Math.min(1, best.n / 160) * 0.2) * 100) / 100;
  const rect = { x: x0 / FW, y: y0 / FH, w: w / FW, h: h / FH }; const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
  if (centralBox(rect)) return null;
  return { zone: (cy < 0.5 ? 't' : 'b') + (cx < 0.5 ? 'l' : 'r') as 'tl', confidence, rect, scores: { floating: confidence }, frames: frames.length };
  }
}


/**
 * Border-based finder: a facecam is a rectangle whose four sides are straight lines that stay at the SAME place in (almost) every frame, anywhere in the picture.
 * Per side we measure how much of its length carries a stable step edge (coverage, 1-cell tolerance); all four sides must be present, the lines must END at the
 * box (they must not run on past the corners - that is game/UI structure) and a person (skin) must be inside. Gaming-only footage keeps no such box.
 */
export function findStableBox(rgb: Uint8Array[], minConfidence = 0.6): FacecamGuess & { why?: string } {
  const none = (why: string, confidence = 0): FacecamGuess & { why: string } => ({ zone: null, confidence, rect: null, scores: {}, frames: rgb.length, why });
  if (rgb.length < 4) return none('too few frames');
  const gs = rgb.map((f) => { const g = new Uint8Array(FW * FH); for (let i = 0; i < FW * FH; i++) g[i] = (0.299 * f[i * 3]! + 0.587 * f[i * 3 + 1]! + 0.114 * f[i * 3 + 2]!) | 0; return g; });
  const T = 28, second = (a: number[]): number => { a.sort((x, y) => x - y); return a[1]!; }; // 2nd weakest frame: one scene flash may hide the box
  const BV = new Uint8Array(FW * FH), BH = new Uint8Array(FW * FH); // stable vertical-line / horizontal-line pixels
  for (let y = 1; y < FH - 1; y++) for (let x = 1; x < FW - 1; x++) { const v: number[] = [], h: number[] = []; for (const g of gs) { v.push(Math.abs(g[y * FW + x + 1]! - g[y * FW + x - 1]!)); h.push(Math.abs(g[(y + 1) * FW + x]! - g[(y - 1) * FW + x]!)); } if (second(v) >= T) BV[y * FW + x] = 1; if (second(h) >= T) BH[y * FW + x] = 1; }
  // dilate 1 cell across the line direction, then prefix sums for O(1) run coverage
  const DV = new Uint8Array(FW * FH), DH = new Uint8Array(FW * FH); for (let y = 1; y < FH - 1; y++) for (let x = 1; x < FW - 1; x++) { DV[y * FW + x] = BV[y * FW + x - 1]! | BV[y * FW + x]! | BV[y * FW + x + 1]!; DH[y * FW + x] = BH[(y - 1) * FW + x]! | BH[y * FW + x]! | BH[(y + 1) * FW + x]!; }
  const PV = new Int32Array((FW + 1) * FH), PH = new Int32Array((FH + 1) * FW); // PV: running sum down each... PV[x][y] over y for column x; PH[y][x] over x for row y
  for (let x = 0; x < FW; x++) for (let y = 0; y < FH; y++) PV[x * (FH + 1) + y + 1] = PV[x * (FH + 1) + y]! + DV[y * FW + x]!; // column-major, stride FH+1
  const PHs = FW + 1; const PHa = new Int32Array(FH * PHs); for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) PHa[y * PHs + x + 1] = PHa[y * PHs + x]! + DH[y * FW + x]!;
  const colCov = (x: number, ya: number, yb: number): number => ya >= yb || x < 1 || x >= FW - 1 ? 0 : (PV[x * (FH + 1) + yb]! - PV[x * (FH + 1) + ya]!) / (yb - ya);
  const rowCov = (y: number, xa: number, xb: number): number => xa >= xb || y < 1 || y >= FH - 1 ? 0 : (PHa[y * PHs + xb]! - PHa[y * PHs + xa]!) / (xb - xa);
  const skin = new Float64Array(FW * FH); for (const f of rgb) for (let i = 0; i < FW * FH; i++) if (isSkin(f[i * 3]!, f[i * 3 + 1]!, f[i * 3 + 2]!)) skin[i]! += 1 / rgb.length;
  const sk = new Float64Array((FW + 1) * (FH + 1)); for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) sk[(y + 1) * (FW + 1) + x + 1] = skin[y * FW + x]! + sk[y * (FW + 1) + x + 1]! + sk[(y + 1) * (FW + 1) + x]! - sk[y * (FW + 1) + x]!;
  const skinIn = (x0: number, y0: number, x1: number, y1: number): number => (sk[y1 * (FW + 1) + x1]! - sk[y0 * (FW + 1) + x1]! - sk[y1 * (FW + 1) + x0]! + sk[y0 * (FW + 1) + x0]!) / Math.max(1, (x1 - x0) * (y1 - y0));
  let best: { s: number; x0: number; y0: number; x1: number; y1: number } | null = null; const MIN = 0.62;
  for (let bw = 22; bw <= 86; bw += 2) for (let bh = 18; bh <= 60; bh += 2) { if (bw / bh < 0.7 || bw / bh > 2.4) continue;
    for (let y0 = 2; y0 + bh < FH - 2; y0 += 2) for (let x0 = 2; x0 + bw < FW - 2; x0 += 2) { const x1 = x0 + bw, y1 = y0 + bh;
      const l = colCov(x0, y0 + 2, y1 - 2); if (l < MIN) continue; const r = colCov(x1, y0 + 2, y1 - 2); if (r < MIN) continue; const t = rowCov(y0, x0 + 2, x1 - 2); if (t < MIN) continue; const b = rowCov(y1, x0 + 2, x1 - 2); if (b < MIN) continue;
      const run = Math.max(colCov(x0, Math.max(1, y0 - 8), y0 - 1), colCov(x0, y1 + 1, Math.min(FH - 1, y1 + 8)), colCov(x1, Math.max(1, y0 - 8), y0 - 1), colCov(x1, y1 + 1, Math.min(FH - 1, y1 + 8)), rowCov(y0, Math.max(1, x0 - 8), x0 - 1), rowCov(y0, x1 + 1, Math.min(FW - 1, x1 + 8)), rowCov(y1, Math.max(1, x0 - 8), x0 - 1), rowCov(y1, x1 + 1, Math.min(FW - 1, x1 + 8)));
      if (run > 0.5) continue; // the lines run on past the corners: structure, not a box
      const sc = Math.min(l, r, t, b) * 0.6 + ((l + r + t + b) / 4) * 0.4; if (!best || sc > best.s + 1e-9 || (sc > best.s - 0.03 && (x1 - x0) * (y1 - y0) > (best.x1 - best.x0) * (best.y1 - best.y0))) best = { s: sc, x0, y0, x1, y1 }; } }
  if (!best) return none('no stable rectangle');
  const sin = skinIn(best.x0, best.y0, best.x1, best.y1); if (sin < 0.012) return none('rectangle has no person inside', best.s);
  const w = best.x1 - best.x0, h = best.y1 - best.y0; const confidence = Math.round(Math.min(1, best.s * 0.8 + Math.min(1, sin / 0.06) * 0.2) * 100) / 100;
  if (confidence < minConfidence) return none('low confidence', confidence);
  const rect = { x: best.x0 / FW, y: best.y0 / FH, w: w / FW, h: h / FH }; const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
  if (centralBox(rect)) return none('box is in the middle of the picture - not a camera');
  return { zone: (cy < 0.5 ? 't' : 'b') + (cx < 0.5 ? 'l' : 'r') as 'tl', confidence, rect, scores: { border: confidence }, frames: rgb.length };
}

/** samples 8 RGB frames across the video; never throws (any failure = "none") */
export function detectFloatingFacecam(path: string, duration: number, minConfidence = 0.6): FacecamGuess & { why?: string } {
  try {
    const n = 8, fps = n / Math.max(4, duration * 0.8);
    const r = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, duration * 0.08)), '-t', String(Math.max(4, duration * 0.84)), '-i', path, '-an', '-vf', `fps=${fps.toFixed(4)},scale=${FW}:${FH}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-frames:v', String(n), '-'], { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
    if (r.status !== 0 || !r.stdout?.length) return { zone: null, confidence: 0, rect: null, scores: {}, frames: 0, why: 'ffmpeg failed' };
    const sz = FW * FH * 3, frames: Uint8Array[] = []; for (let o = 0; o + sz <= r.stdout.length; o += sz) frames.push(new Uint8Array(r.stdout.subarray(o, o + sz)));
    const a = findStableBox(frames, minConfidence); return a.zone ? a : findFloatingFacecam(frames, minConfidence); // border box first (precise), steady-face blob as the fallback
  } catch (e) { return { zone: null, confidence: 0, rect: null, scores: {}, frames: 0, why: (e as Error).message }; }
}

/** Which facecam answer to trust: a STRONG corner box wins; a weak corner guess ("weak edges + face inside") or no corner box loses to the precise border-box/steady-face finder. */
export function pickFacecam<T extends { zone: string | null; note?: string }, F extends { zone: string | null }>(corner: T, floating: F | null | undefined): T | F {
  const weak = !corner.zone || /weak/.test(corner.note ?? ''); return weak && floating?.zone ? floating : corner;
}

/** Frames from ONE clip window of the source (scene-wise re-detection: a camera can appear, move or vanish between scenes, so the whole-video guess is re-checked on the clip's own seconds). */
export function sampleRgb(path: string, startSec: number, durSec: number, n = 8): Uint8Array[] {
  const dur = Math.max(2, durSec), fps = n / dur;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, startSec)), '-t', String(dur), '-i', path, '-an', '-vf', `fps=${fps.toFixed(4)},scale=${FW}:${FH}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-frames:v', String(n), '-'], { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
  const sz = FW * FH * 3, out: Uint8Array[] = []; if (r.status !== 0 || !r.stdout?.length) return out; for (let o = 0; o + sz <= r.stdout.length; o += sz) out.push(new Uint8Array(r.stdout.subarray(o, o + sz))); return out;
}
export interface WindowVerdict { action: 'kept' | 'switched' | 'appeared' | 'unverified' | 'none'; note: string; found: (FacecamGuess & { why?: string }) | null }
const ovl = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number => { const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)), i = ix * iy; return i / (a.w * a.h + b.w * b.h - i || 1); };
/** pure: whole-video camera box (or null) + what the finders see inside this clip's window -> keep / switch / appeared / unverified. A window finding below 75 % never replaces anything (a dim cam is often invisible to the finders), so a valid prior is only flagged "unverified", never dropped on silence. */
export function reconcileWindow(prior: { x: number; y: number; w: number; h: number } | null, frames: Uint8Array[], minConfidence = 0.75): WindowVerdict {
  if (frames.length < 4) return { action: prior ? 'unverified' : 'none', note: 'too few frames in this clip window', found: null };
  const a = findStableBox(frames, minConfidence); const found = a.zone ? a : findFloatingFacecam(frames, minConfidence);
  if (!found.zone || !found.rect || found.confidence < minConfidence) return { action: prior ? 'unverified' : 'none', note: prior ? 'camera not confirmed inside this clip window (kept, flagged)' : 'no camera in this clip window', found: null };
  if (!prior) return { action: 'appeared', note: 'camera found in this clip window although the whole-video scan had none', found };
  return ovl(prior, found.rect) >= 0.4 ? { action: 'kept', note: 'camera confirmed in this clip window', found } : { action: 'switched', note: `scene change: camera is elsewhere in this clip window (${found.zone}), whole-video box not used`, found };
}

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
