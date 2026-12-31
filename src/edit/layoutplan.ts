/**
 * Layout planner (pure geometry, no ffmpeg). One source of truth for BOTH the picture filter graph (filters.ts) and the caption anchor (captions.ts / render.ts),
 * so the captions always sit directly under the main video and the 9:16 canvas has no big dead area: the whole block (cam + game + caption zone) is centred.
 *   fit      = B/C : one centred picture (aspect kept) on a blurred copy of itself, captions right under it
 *   cam_stack = A  : facecam on top (aspect kept), gameplay centre, captions right under the gameplay
 */
export type LayoutClass = 'A' | 'B' | 'C' | 'D'; // A facecam+gameplay, B gameplay no cam, C non-gameplay, D uncertain (safe fit fallback)
export interface Plan { kind: 'fit' | 'cam_stack'; gameY: number; gameH: number; camY?: number; camH?: number; camW?: number; camBox?: number; captionTop: number; captionZoneH: number; usedH: number }
const ev = (n: number): number => Math.round(n / 2) * 2;
export function planLayout(o: { kind: 'fit' | 'cam_stack'; outW: number; outH: number; /** displayed width/height of the main (game) picture */ fgAspect: number; /** facecam width/height (cam_stack) */ camAspect?: number; /** px kept free at the very top (title strip) */ reserve?: number }): Plan {
  const W = o.outW, H = o.outH, reserve = Math.max(0, o.reserve ?? 0);
  const capZone = ev(H * 0.14), gap = ev(H * 0.018), safeBottom = Math.round(H * 0.92);
  let gameH = ev(Math.min(W / Math.max(0.2, o.fgAspect), o.kind === 'fit' ? H * 0.8 : H * 0.62));
  if (o.kind === 'fit') {
    const total = gameH + gap + capZone; const y = Math.max(reserve, Math.min(ev((H - total) / 2), safeBottom - total));
    return { kind: 'fit', gameY: y, gameH, captionTop: y + gameH + gap, captionZoneH: capZone, usedH: total };
  }
  // cam_stack: the cam panel gets the big share like the owner's good references: tighter caption zone + lower safe margin (captions sit just under the game picture)
  const capZ = ev(H * 0.1), sb = Math.round(H * 0.97);
  const b = 4, ca = Math.max(0.4, o.camAspect ?? 4 / 3);
  // owner's reference: the cam spans the FULL width and takes all the height left over (cover-cropped), not a small centred box
  let camH = ev(H * 0.37); /* r167 (owner Dec 31): 44 % pushed the game too low (hidden behind platform buttons) - cam 37 % at the very top, game lands near the screen centre */ void ca; /* owner's good references: the cam panel is always the big top block (~44 % of the height, cover-cropped), whatever the shape of the cam box in the source */ const fixed = gameH + gap * 2 + capZ + 2 * b; const top0 = Math.max(reserve, ev(H * 0.006)); const room = sb - top0; /* a small top margin even when the cam is big, so the block stays visually centred */
  if (camH + fixed > room) camH = ev(Math.max(H * 0.15, room - fixed));
  if (camH + fixed > room) { gameH = ev(Math.max(H * 0.2, room - camH - gap * 2 - capZ - 2 * b)); }
  const camW = ev(W - 2 * b); const total = camH + 2 * b + gap + gameH + gap + capZ;
  const y0 = top0; /* r167: block starts at the top - no empty strip above the cam */ const gameY = y0 + camH + 2 * b + gap;
  return { kind: 'cam_stack', camY: y0, camH, camW, camBox: b, gameY, gameH, captionTop: gameY + gameH + gap, captionZoneH: capZ, usedH: total };
}

/** classification from real-frame detector results (never from filename/metadata). Fallback for D is the non-destructive fit layout. */
export function classifyLayout(i: { gaming: boolean; cam: { zone: string | null; confidence: number; hasHint?: boolean } | null; minConfidence: number }): { cls: LayoutClass; reason: string } {
  const c = i.cam;
  if (c?.zone && c.confidence >= i.minConfidence) return { cls: 'A', reason: `facecam found (${c.zone}, ${Math.round(c.confidence * 100)}%)` };
  if (c && (c.hasHint || (c.confidence >= 0.4 && c.confidence < i.minConfidence))) return { cls: 'D', reason: `facecam uncertain (${Math.round(c.confidence * 100)}% < ${Math.round(i.minConfidence * 100)}%): safe fit layout` };
  return i.gaming ? { cls: 'B', reason: 'gameplay, no facecam found' } : { cls: 'C', reason: 'no facecam, not gameplay' };
}
