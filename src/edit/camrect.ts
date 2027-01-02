/**
 * Facecam finder v3 (no AI model, ffmpeg + pure maths, works on Termux): a facecam is a RECTANGLE whose sides are straight edges that stay at the same place
 * in (almost) every sampled frame, ANYWHERE in the picture - corners, edges, floating - and a live person (skin + motion) is inside it.
 *  - sides lying on the picture border count as present (corner / edge-glued cams), the others must carry a stable edge (wide kernel: soft/compressed edges work)
 *  - lines that run on past the corners are game/HUD structure, not a box
 *  - the inside must contain a person (skin colour) AND move a little (a minimap / static HUD box has neither); game characters/NPCs/posters have no stable rectangle
 *  - answer is one of: found (confident) | uncertain (a plausible box but not sure -> caller sends the clip to manual review) | none
 * Verified on real pixels cut from the owner's clip (cam bottom-left) and on the same footage with the cam pasted to other positions + a no-cam copy (test/camrect.test.ts).
 */
export const CW = 320, CH = 180;
export interface CamRect { x: number; y: number; w: number; h: number }
export interface CamFind { status: 'found' | 'uncertain' | 'none'; confidence: number; rect: CamRect | null; why: string; sides: { l: number; r: number; t: number; b: number } | null; skin: number; motion: number; frames: number }

const isSkin = (r: number, g: number, b: number): boolean => { const Y = 0.299 * r + 0.587 * g + 0.114 * b, cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b; return Y > 45 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > g && r > b; };

export function findCamRect(rgb: Uint8Array[], o: { srcAspect?: number; minConfidence?: number; uncertainFrom?: number; probe?: { x0: number; y0: number; x1: number; y1: number } } = {}): CamFind {
  const minC = o.minConfidence ?? 0.7, unc = o.uncertainFrom ?? 0.5; const W = CW, H = CH;
  const none = (why: string, confidence = 0): CamFind => ({ status: 'none', confidence, rect: null, why, sides: null, skin: 0, motion: 0, frames: rgb.length });
  if (rgb.length < 4) return none('too few frames');
  const gs = rgb.map((f) => { const g = new Float32Array(W * H); for (let i = 0; i < W * H; i++) g[i] = 0.299 * f[i * 3]! + 0.587 * f[i * 3 + 1]! + 0.114 * f[i * 3 + 2]!; return g; });
  const T = 14, second = (a: number[]): number => { a.sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * 0.3))]!; }; // 30th percentile: up to ~3 of 10 frames may hide the box (scene flash, fade, zoom)
  const BV = new Uint8Array(W * H), BH = new Uint8Array(W * H);
  for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
    const v: number[] = [], h: number[] = [];
    for (const g of gs) { const i = y * W + x; v.push(Math.abs((g[i + 1]! + g[i + 2]! + g[i + 3]!) - (g[i - 1]! + g[i - 2]! + g[i - 3]!)) / 3); h.push(Math.abs((g[i + W]! + g[i + 2 * W]! + g[i + 3 * W]!) - (g[i - W]! + g[i - 2 * W]! + g[i - 3 * W]!)) / 3); }
    if (second(v) >= T) BV[y * W + x] = 1; if (second(h) >= T) BH[y * W + x] = 1;
  }
  const D = 2; const DV = new Uint8Array(W * H), DH = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0, b = 0; for (let d = -D; d <= D; d++) { if (x + d >= 0 && x + d < W) a |= BV[y * W + x + d]!; if (y + d >= 0 && y + d < H) b |= BH[(y + d) * W + x]!; } DV[y * W + x] = a; DH[y * W + x] = b; }
  const PVs = H + 1, PV = new Int32Array(W * PVs); for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) PV[x * PVs + y + 1] = PV[x * PVs + y]! + DV[y * W + x]!;
  const PHs = W + 1, PHa = new Int32Array(H * PHs); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) PHa[y * PHs + x + 1] = PHa[y * PHs + x]! + DH[y * W + x]!;
  const col = (x: number, ya: number, yb: number): number => ya >= yb || x < 0 || x >= W ? 0 : (PV[x * PVs + yb]! - PV[x * PVs + ya]!) / (yb - ya);
  const row = (y: number, xa: number, xb: number): number => xa >= xb || y < 0 || y >= H ? 0 : (PHa[y * PHs + xb]! - PHa[y * PHs + xa]!) / (xb - xa);
  // skin (per pixel, share of frames) + motion (mean abs frame-to-frame difference) as integral images
  const sk = new Float64Array((W + 1) * (H + 1)), mo = new Float64Array((W + 1) * (H + 1)); const S1 = W + 1;
  const skp = new Float32Array(W * H), mop = new Float32Array(W * H);
  for (const f of rgb) for (let i = 0; i < W * H; i++) if (isSkin(f[i * 3]!, f[i * 3 + 1]!, f[i * 3 + 2]!)) skp[i]! += 1 / rgb.length;
  for (let k = 1; k < gs.length; k++) for (let i = 0; i < W * H; i++) mop[i]! += Math.abs(gs[k]![i]! - gs[k - 1]![i]!) / (gs.length - 1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y + 1) * S1 + x + 1; sk[i] = skp[y * W + x]! + sk[i - S1]! + sk[i - 1]! - sk[i - S1 - 1]!; mo[i] = mop[y * W + x]! + mo[i - S1]! + mo[i - 1]! - mo[i - S1 - 1]!; }
  const area = (a: Float64Array, x0: number, y0: number, x1: number, y1: number): number => (a[y1 * S1 + x1]! - a[y0 * S1 + x1]! - a[y1 * S1 + x0]! + a[y0 * S1 + x0]!) / Math.max(1, (x1 - x0) * (y1 - y0));
  if (o.probe) { const { x0, y0, x1, y1 } = o.probe; return { ...none(`probe l=${col(x0, y0 + 3, y1 - 3).toFixed(2)} r=${col(x1, y0 + 3, y1 - 3).toFixed(2)} t=${row(y0, x0 + 3, x1 - 3).toFixed(2)} b=${row(y1, x0 + 3, x1 - 3).toFixed(2)}`) }; }
  const MIN = 0.6, EDGE = 3; type Cand = { s: number; x0: number; y0: number; x1: number; y1: number; l: number; r: number; t: number; b: number }; let best: Cand | null = null; const pool: Cand[] = [];
  const K = (o.srcAspect && o.srcAspect > 0 ? o.srcAspect : CW / CH) / (CW / CH), BWMAX = K < 0.8 ? 215 : 150; /* portrait source (an already-edited vertical video): the cam can be 2/3 of the width; aspect is judged in REAL source pixels, not in the 320x180 sample */
  for (let bw = 40; bw <= BWMAX; bw += 3) for (let bh = 30; bh <= 110; bh += 3) { const ra = (bw / bh) * K; if (ra < 0.7 || ra > 2.6) continue;
    for (let y0 = 0; y0 + bh <= H; y0 += 2) for (let x0 = 0; x0 + bw <= W; x0 += 2) {
      const x1 = x0 + bw, y1 = y0 + bh; const bl = x0 <= EDGE, br = x1 >= W - EDGE, bt = y0 <= EDGE, bb = y1 >= H - EDGE;
      if ((bl ? 1 : 0) + (br ? 1 : 0) + (bt ? 1 : 0) + (bb ? 1 : 0) > 2) continue; // a box glued to 3+ borders is the whole picture, not a cam
      const l = bl ? 1 : col(x0, y0 + 3, y1 - 3), r = br ? 1 : col(x1, y0 + 3, y1 - 3), t = bt ? 1 : row(y0, x0 + 3, x1 - 3), b = bb ? 1 : row(y1, x0 + 3, x1 - 3);
      { const v = [l, r, t, b].sort((p, q) => p - q); if (v[0]! < MIN) continue; } /* all four sides >= 0.6, or ONE soft side (>= 0.4: a cam glued to a game panel has a fuzzy edge) with the other three strong */
      const run = Math.max(bl || bt ? 0 : col(x0, Math.max(0, y0 - 14), y0 - 2), bl || bb ? 0 : col(x0, y1 + 2, Math.min(H, y1 + 14)), br || bt ? 0 : col(x1, Math.max(0, y0 - 14), y0 - 2), br || bb ? 0 : col(x1, y1 + 2, Math.min(H, y1 + 14)), bt || bl ? 0 : row(y0, Math.max(0, x0 - 14), x0 - 2), bt || br ? 0 : row(y0, x1 + 2, Math.min(W, x1 + 14)), bb || bl ? 0 : row(y1, Math.max(0, x0 - 14), x0 - 2), bb || br ? 0 : row(y1, x1 + 2, Math.min(W, x1 + 14)));
      if (run > 0.55) continue; // lines run on past the corners: structure, not a box
      const real = [l, r, t, b].filter((_, i) => ![bl, br, bt, bb][i]); const sc = Math.min(...real) * 0.6 + (real.reduce((a, c) => a + c, 0) / real.length) * 0.4;
      if (!best || sc > best.s + 1e-9 || (sc > best.s - 0.03 && bw * bh > (best.x1 - best.x0) * (best.y1 - best.y0))) best = { s: sc, x0, y0, x1, y1, l, r, t, b };
      pool.push({ s: sc, x0, y0, x1, y1, l, r, t, b }); if (pool.length > 3000) { pool.sort((p, q) => q.s - p.s); pool.length = 300; }
    } }
  if (!best) return none('no stable rectangle');
  { /* r156: the best-scoring box can be an INNER part of the camera (chin+shoulder only in the top panel). Prefer the OUTERMOST valid candidate that contains it: bigger, still a clean rectangle (score within 0.12), at most 1.7x per side. */
    const b0 = best; const inner = (c: Cand): boolean => c.x0 <= b0.x0 + 2 && c.y0 <= b0.y0 + 2 && c.x1 >= b0.x1 - 2 && c.y1 >= b0.y1 - 2;
    let big: Cand | null = null; for (const c of pool) { if (!inner(c) || c.s < b0.s - 0.12) continue; if ((c.x1 - c.x0) > (b0.x1 - b0.x0) * 1.7 || (c.y1 - c.y0) > (b0.y1 - b0.y0) * 1.7) continue; if (!big || (c.x1 - c.x0) * (c.y1 - c.y0) > (big.x1 - big.x0) * (big.y1 - big.y0)) big = c; }
    if (big) best = big; }
  const skin = area(sk, best.x0, best.y0, best.x1, best.y1), motion = (() => { const mx = Math.max(2, Math.round((best.x1 - best.x0) * 0.14)), my = Math.max(2, Math.round((best.y1 - best.y0) * 0.14)); return area(mo, best.x0 + mx, best.y0 + my, best.x1 - mx, best.y1 - my); })(); /* inner part only: the rectangle's rim touches moving gameplay and would make a frozen overlay look alive */
  const rect: CamRect = { x: best.x0 / W, y: best.y0 / H, w: (best.x1 - best.x0) / W, h: (best.y1 - best.y0) / H };
  const sides = { l: best.l, r: best.r, t: best.t, b: best.b };
  if (skin < 0.04) return { ...none('rectangle has no person inside (HUD/minimap/overlay)', best.s), rect: null, skin, motion, sides };
  if (motion < 0.8) return { ...none('rectangle inside is frozen (static overlay, not a live camera)', best.s), skin, motion, sides };
  const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
  const confidence = Math.round(Math.min(1, best.s * 0.75 + Math.min(1, skin / 0.06) * 0.25) * 100) / 100;
  const glued = rect.x <= 0.02 || rect.y <= 0.02 || rect.x + rect.w >= 0.98 || rect.y + rect.h >= 0.98; /* touching a picture edge = a placed overlay, not a character standing mid-screen */
  if (!glued && cx > 0.3 && cx < 0.7 && cy > 0.25 && cy < 0.6) return { status: 'uncertain', confidence: Math.min(confidence, unc), rect, why: 'box is in the middle of the picture (could be the player character) - manual review', sides, skin, motion, frames: rgb.length };
  if (confidence >= minC) return { status: 'found', confidence, rect, why: 'stable box with a live person inside', sides, skin, motion, frames: rgb.length };
  if (confidence >= unc) return { status: 'uncertain', confidence, rect, why: 'plausible camera box but not sure - manual review', sides, skin, motion, frames: rgb.length };
  return { ...none('weak box', confidence), skin, motion, sides };
}

/** sample n frames spread over [startSec, startSec+durSec] at 320x180 RGB. Never throws (empty = failed). */
export async function sampleCam(path: string, startSec: number, durSec: number, n = 10): Promise<Uint8Array[]> {
  const { spawnSync } = await import('node:child_process'); const dur = Math.max(4, durSec), fps = n / dur;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, startSec)), '-t', String(dur), '-i', path, '-an', '-vf', `fps=${fps.toFixed(4)},scale=${CW}:${CH}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-frames:v', String(n), '-'], { maxBuffer: 128 * 1024 * 1024, timeout: 90_000 });
  const sz = CW * CH * 3, out: Uint8Array[] = []; if (r.status !== 0 || !r.stdout?.length) return out; for (let o = 0; o + sz <= r.stdout.length; o += sz) out.push(new Uint8Array(r.stdout.subarray(o, o + sz))); return out;
}
export async function detectCamRect(path: string, duration: number, minConfidence = 0.7): Promise<CamFind> {
  try { const fr = await sampleCam(path, Math.max(0, duration * 0.05), Math.max(4, duration * 0.9), 10); { const ar = await aspectOf(path); if (ar < 0.8) return PORTRAIT; return findCamRect(fr, { minConfidence, srcAspect: ar }); } } catch (e) { return { status: 'none', confidence: 0, rect: null, why: (e as Error).message, sides: null, skin: 0, motion: 0, frames: 0 }; }
}

/** Same finder on ONE clip's own seconds (dynamic tracking: the camera may have moved / appeared / vanished since the whole-video guess). */
export async function detectCamWindow(path: string, startSec: number, durSec: number, minConfidence = 0.7): Promise<CamFind> {
  try { { const ar = await aspectOf(path); if (ar < 0.8) return PORTRAIT; return findCamRect(await sampleCam(path, startSec, durSec, 12), { minConfidence, srcAspect: ar }); } } catch (e) { return { status: 'none', confidence: 0, rect: null, why: (e as Error).message, sides: null, skin: 0, motion: 0, frames: 0 }; }
}
/** Two boxes are "the same camera" when they overlap this much (intersection over union). */
/** share of rectangle `a` that lies inside rectangle `b` (1 = a is completely inside b) */
export function rectInside(a: CamRect, b: CamRect): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (ix * iy) / (a.w * a.h || 1);
}
export function rectIou(a: CamRect, b: CamRect): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)), i = ix * iy;
  return i / (a.w * a.h + b.w * b.h - i || 1);
}
/** Is there still a person (skin) inside this box on these frames? Used to drop a camera panel in a scene where the streamer's cam is gone (no fake / empty cam box). */
/** r170: mean frame-to-frame change inside the box (0-255). A live camera (even sunglasses / dark skin / hoodie) moves; a vanished/static panel does not. */
export function rectMotion(rgb: Uint8Array[], r: CamRect): number {
  if (rgb.length < 2) return 0; const x0 = Math.floor(r.x * CW), x1 = Math.min(CW, Math.ceil((r.x + r.w) * CW)), y0 = Math.floor(r.y * CH), y1 = Math.min(CH, Math.ceil((r.y + r.h) * CH)); let d = 0, n = 0;
  for (let k = 1; k < rgb.length; k++) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * CW + x) * 3; d += Math.abs(rgb[k]![i]! - rgb[k - 1]![i]!) + Math.abs(rgb[k]![i + 1]! - rgb[k - 1]![i + 1]!) + Math.abs(rgb[k]![i + 2]! - rgb[k - 1]![i + 2]!); n += 3; }
  return n ? d / n : 0;
}
export function rectSkin(rgb: Uint8Array[], r: CamRect): number {
  if (!rgb.length) return 0; const x0 = Math.floor(r.x * CW), x1 = Math.min(CW, Math.ceil((r.x + r.w) * CW)), y0 = Math.floor(r.y * CH), y1 = Math.min(CH, Math.ceil((r.y + r.h) * CH)); let n = 0, tot = 0;
  for (const f of rgb) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * CW + x) * 3; tot++; if (isSkin(f[i]!, f[i + 1]!, f[i + 2]!)) n++; }
  return tot ? n / tot : 0;
}

async function aspectOf(path: string): Promise<number> { try { const { probe } = await import('../media/probe.ts'); const m = await probe(path); return m.width / m.height; } catch { return CW / CH; } }

/** An already-vertical source is a FINISHED layout (cam, game and captions composed by someone else): we pass it through instead of guessing a box inside it (measured: boxes found inside such edits cut the face). */
const PORTRAIT: CamFind = { status: 'none', confidence: 0, rect: null, why: 'portrait source: already a finished vertical layout, kept as is', sides: null, skin: 0, motion: 0, frames: 0 };
