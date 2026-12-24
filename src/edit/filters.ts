import { zoomExpr } from './beats.ts';
import { addVfx, type VfxOpts } from './vfx.ts';
import { planLayout, type Plan } from './layoutplan.ts';
// Pure filtergraph builders (unit-testable). Every treatment is recorded so the manifest is truthful.
export type Mood = 'funny' | 'sad' | 'happy' | 'shock' | 'aggressive' | 'cute' | 'high_energy' | 'dynamic_visuals' | 'dialogue' | 'general' | string;

export interface Treatment { dimension: string; applied: boolean; detail: string }

/** The full set of editing dimensions this engine can apply. Coverage = applied / total (honest, measured from the manifest). */
export const DIMENSIONS = ['reframe_9x16', 'color_grade', 'contrast_exposure', 'vignette', 'dynamic_zoom', 'glow', 'sharpen', 'captions', 'title_animation', 'fade_transition', 'voice_enhance', 'loudness_norm', 'noise_reduction', 'music_ducking', 'speed_ramp', 'beat_effects', 'cinematic_lut', 'film_grain', 'particles', 'light_leak', 'flash_transition', 'progress_bar', 'jump_cuts', 'emphasis_zoom'] as const;

export function gradeFor(mood: Mood): { eq: string; balance: string; detail: string } {
  switch (mood) {
    case 'sad': return { eq: 'eq=contrast=1.08:saturation=0.8:brightness=-0.02', balance: 'colorbalance=bs=0.06:rs=-0.04', detail: 'cool desaturated' };
    case 'aggressive': return { eq: 'eq=contrast=1.2:saturation=1.1:brightness=-0.03', balance: 'colorbalance=rs=0.08:bs=-0.05', detail: 'high-contrast warm-red' };
    case 'funny': case 'happy': case 'cute': return { eq: 'eq=contrast=1.06:saturation=1.25:brightness=0.03', balance: 'colorbalance=rs=0.03:gs=0.01', detail: 'bright warm saturated' };
    case 'shock': case 'high_energy': return { eq: 'eq=contrast=1.15:saturation=1.2', balance: 'colorbalance=bs=0.03', detail: 'punchy contrast' };
    default: return { eq: 'eq=contrast=1.08:saturation=1.1', balance: 'colorbalance=rs=0.02:bs=-0.02', detail: 'neutral cinematic' };
  }
}

/** Screen-blend two video labels in RGB (gbrp). Blending in yuv420p also blends the chroma planes, which shifts every colour toward magenta (the pink tint bug). */
/** Luma-only screen blend in yuv420p (no RGB round-trip: ~9x cheaper at 1080x1920). Chroma of the base picture is kept untouched, so no tint shift. Both inputs must be yuv420p, same size. Used for white-ish layers (bloom, dust). */
export function screenBlendLuma(parts: string[], a: string, b: string, out: string, opacity: number): void {
  parts.push(`[${a}]format=yuv420p[${a}_y];[${b}]format=yuv420p[${b}_y];[${a}_y][${b}_y]blend=c0_mode=screen:c0_opacity=${opacity}:c1_expr=A:c2_expr=A:shortest=1[${out}]`); // `curves`/LUT can leave RGB planes: force yuv so plane 0 really is luma
}
export interface VideoGraphOpts {
  /** fit layout: solid colour (#rrggbb) behind the picture instead of the blurred copy */ bgColor?: string;
  inW: number; inH: number; outW: number; outH: number; fps: number; duration: number; mood: Mood;
  reframe: 'crop' | 'fit_blur' | 'gamer_stack' | 'split_gameplay' | 'facecam_top' | 'multi_stack'; /** multi_stack: one tile per person (2..3), horizontal centres 0..1 of each person in the source, stacked top to bottom */ tiles?: { cx: number }[]; /** facecam_top: room reserved at the very top for the title strip (px) */ topReserve?: number; fillIdx?: number; facecam?: { x: number; y: number; w: number; h: number }; /** facecam_top: paint the cam out of the gameplay panel so it is not shown twice (default true) */ coverCam?: boolean; fitZoom?: number; cropXFrac?: number; cropTrack?: [number, number][]; // 0..1 center of subject horizontally (from face tracking), default .5
  /** one of SPEEDS (1 = unchanged); applied after the captions are burned in, so words stay in sync */ speed?: number; deinterlace?: boolean; assPath?: string; fontsDir?: string; zoom: boolean; glow: boolean; fade: boolean; punch?: number[]; closeups?: { start: number; end: number }[];
  vfx?: Omit<VfxOpts, 'w' | 'h' | 'fps' | 'duration' | 'mood'>;
}

/** Escape a path for use inside an ffmpeg filter argument. */
export const escFilterPath = (p: string) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/,/g, '\\,').replace(/\[/g, '\\[').replace(/\]/g, '\\]');

/** Facecam rectangles are detected on the face/box and often start BELOW the top of the head (owner clips: head cut at the top). Grow the crop upward by 14% of its height (clamped to the frame) so the head-room is always inside. */
export const CAM_HEADROOM = 0.14;
export const withHeadroom = (f: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } => { const up = Math.min(f.y, f.h * CAM_HEADROOM); return { x: f.x, y: f.y - up, w: f.w, h: f.h + up }; };
/** Reframe to 9:16 producing label [base]. Exported so the change-measurement baseline uses the identical crop. */
/** Look-ahead: the whole face track is known offline, so the virtual camera starts moving this many seconds BEFORE the speaker does (anticipation, like a human operator) instead of lagging behind. */
export const CROP_LEAD_SEC = 0.15;
/** geometry of the picture block for the two stacked layouts (null for the others). Same numbers drive the filter graph and the caption anchor. */
export function layoutFor(o: Pick<VideoGraphOpts, 'inW' | 'inH' | 'outW' | 'outH' | 'reframe' | 'facecam' | 'fitZoom' | 'topReserve'>): Plan | null {
  const reserve = Math.max(0, o.topReserve ?? 0);
  if (o.reframe === 'facecam_top' && o.facecam) return planLayout({ kind: 'cam_stack', outW: o.outW, outH: o.outH, fgAspect: o.inW / o.inH, camAspect: (o.facecam.w * o.inW) / (o.facecam.h * o.inH), reserve });
  if (o.reframe === 'fit_blur') { const fz = o.inW / o.inH > 1.2 ? Math.min(1, Math.max(0.6, o.fitZoom ?? 1)) : 1; return planLayout({ kind: 'fit', outW: o.outW, outH: o.outH, fgAspect: (o.inW * fz) / o.inH, reserve }); }
  return null;
}
export function reframeParts(o: Pick<VideoGraphOpts, 'inW' | 'inH' | 'outW' | 'outH' | 'reframe' | 'cropXFrac' | 'cropTrack' | 'facecam' | 'coverCam' | 'fillIdx' | 'fitZoom' | 'topReserve' | 'bgColor' | 'tiles'>, inLabel = '0:v'): { parts: string[]; treatments: Treatment[] } {
  const parts: string[] = []; const t: Treatment[] = [];
  const aspectIn = o.inW / o.inH; const aspectOut = o.outW / o.outH;
  const alreadyVertical = Math.abs(aspectIn - aspectOut) < 0.02;

  if (o.reframe === 'split_gameplay' && o.fillIdx !== undefined) {
    // split screen: the clip on top, the owner's own looping gameplay/satisfying footage (muted) on the bottom — a retention layout
    const topH = Math.round(o.outH * 0.56 / 2) * 2, botH = o.outH - topH;
    parts.push(`[${inLabel}]scale=${o.outW}:${topH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${o.outW}:${topH}[gtop];[${o.fillIdx}:v]scale=${o.outW}:${botH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${o.outW}:${botH},setsar=1[fbot];[gtop][fbot]vstack=inputs=2,setsar=1[base]`);
    t.push({ dimension: 'reframe_9x16', applied: true, detail: `split screen: clip top ${topH}px + gameplay filler bottom ${botH}px` });
  } else if (alreadyVertical) {
    parts.push(`[${inLabel}]scale=${o.outW}:${o.outH}:flags=lanczos,setsar=1[base]`);
    t.push({ dimension: 'reframe_9x16', applied: false, detail: 'source already 9:16' });
  } else if (o.reframe === 'gamer_stack' && o.facecam) {
    // gameplay on top (centre-cropped to fill 60% of the height), streamer's facecam rectangle on the bottom 40%
    const topH = Math.round(o.outH * 0.6 / 2) * 2, botH = o.outH - topH, f = o.facecam, fh = withHeadroom(f);
    parts.push(`[${inLabel}]split=2[gp][fc];[gp]scale=${o.outW}:${topH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${o.outW}:${topH}[gtop];`
      + `[fc]crop=w='trunc(iw*${fh.w.toFixed(4)}/2)*2':h='trunc(ih*${fh.h.toFixed(4)}/2)*2':x='trunc(iw*${fh.x.toFixed(4)}/2)*2':y='trunc(ih*${fh.y.toFixed(4)}/2)*2',scale=${o.outW}:${botH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${o.outW}:${botH}:(iw-ow)/2:(ih-oh)*0.06[fbot];`
      + `[gtop][fbot]vstack=inputs=2,setsar=1[base]`);
    t.push({ dimension: 'reframe_9x16', applied: true, detail: `gamer stack: gameplay top ${topH}px + facecam bottom ${botH}px` });
  } else if (o.reframe === 'facecam_top' && o.facecam) {
    // streamer layout (planned by layoutplan.ts): facecam on TOP (aspect kept), whole gameplay in the CENTRE with the cam painted out of it, captions directly below; block centred on a blurred copy of the same video
    const W = o.outW, H = o.outH, f = o.facecam, fh = withHeadroom(f); const pl = layoutFor(o)!;
    const gameW = Math.min(W, Math.round((pl.gameH * o.inW) / o.inH / 2) * 2); const camW = pl.camW!, camH = pl.camH!;
    let cover = '';
    if (o.coverCam !== false) { const x = Math.max(1, Math.round(f.x * o.inW)), y = Math.max(1, Math.round(f.y * o.inH)); const w = Math.min(o.inW - 1 - x, Math.round(f.w * o.inW)), h = Math.min(o.inH - 1 - y, Math.round(f.h * o.inH)); if (w >= 8 && h >= 8) cover = `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=0x0c0c14@1:t=fill,`; /* delogo interpolates from the cam's own pixels at a frame edge, so a flat dark panel is the only reliable way to hide it */ }
    parts.push(`[${inLabel}]split=3[bg][gm][fc];[bg]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:3,eq=brightness=-0.15[bgb];`
      + `[gm]${cover}scale=${gameW}:${pl.gameH}:flags=lanczos,setsar=1[gmv];`
      + `[fc]crop=w='trunc(iw*${fh.w.toFixed(4)}/2)*2':h='trunc(ih*${fh.h.toFixed(4)}/2)*2':x='trunc(iw*${fh.x.toFixed(4)}/2)*2':y='trunc(ih*${fh.y.toFixed(4)}/2)*2',scale=${camW}:${camH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${camW}:${camH}:(iw-ow)/2:(ih-oh)*0.06,pad=iw+${2 * pl.camBox!}:ih+${2 * pl.camBox!}:${pl.camBox}:${pl.camBox}:color=white@0.92,setsar=1[fcv];`
      + `[bgb][gmv]overlay=(W-w)/2:${pl.gameY}[t1];[t1][fcv]overlay=(W-w)/2:${pl.camY},setsar=1[base]`);
    t.push({ dimension: 'reframe_9x16', applied: true, detail: `facecam top (${camW}x${camH}), gameplay centre at y=${pl.gameY} (${gameW}x${pl.gameH})${cover ? ', cam hidden in the gameplay panel' : ''}, captions from y=${pl.captionTop}` });
  } else if (o.reframe === 'multi_stack' && o.tiles && o.tiles.length >= 2 && o.tiles.length <= 3) {
    // 2-3 people: one full-height crop of the source per person (centred on them), each scaled to its own band, stacked top to bottom (nothing is stretched)
    const n = o.tiles.length; const bandH = Math.floor(o.outH / n / 2) * 2; const hs = o.tiles.map((_, i) => (i < n - 1 ? bandH : o.outH - bandH * (n - 1)));
    const tiles = o.tiles.map((tl, i) => `[t${i}]crop=w='min(iw,trunc(ih*${o.outW}/${hs[i]}/2)*2)':h=ih:x='max(0,min(iw-ow,iw*${Math.min(0.95, Math.max(0.05, tl.cx)).toFixed(3)}-ow/2))':y=0,scale=${o.outW}:${hs[i]}:force_original_aspect_ratio=increase:flags=lanczos,crop=${o.outW}:${hs[i]},setsar=1[s${i}]`);
    parts.push(`[${inLabel}]split=${n}${o.tiles.map((_, i) => `[t${i}]`).join('')};${tiles.join(';')};${o.tiles.map((_, i) => `[s${i}]`).join('')}vstack=inputs=${n},setsar=1[base]`);
    t.push({ dimension: 'reframe_9x16', applied: true, detail: `multi-person stack: ${n} tiles (${hs.join('+')}px), each centred on one person` });
  } else if (o.reframe === 'fit_blur') {
    const fz = o.inW / o.inH > 1.2 ? Math.min(1, Math.max(0.6, o.fitZoom ?? 1)) : 1; // wide source: trim the empty sides so the picture is bigger (less blur above/below)
    const fitPl = layoutFor(o)!;
    parts.push(`[${inLabel}]split=2[bg][fg];[bg]scale=${o.outW}:${o.outH}:force_original_aspect_ratio=increase,crop=${o.outW}:${o.outH},${/^#[0-9a-f]{6}$/i.test(o.bgColor ?? '') ? `drawbox=x=0:y=0:w=iw:h=ih:color=0x${o.bgColor!.slice(1)}@1:t=fill` : 'boxblur=24:3,eq=brightness=-0.08'}[bgb];[fg]${fz < 0.99 ? `crop=w='trunc(iw*${fz.toFixed(3)}/2)*2':h=ih:x='max(0,min(iw-ow,iw*${(o.cropXFrac ?? 0.5).toFixed(3)}-ow/2))':y=0,` : ''}scale=${o.outW}:${fitPl.gameH}:force_original_aspect_ratio=decrease:flags=lanczos[fgs];[bgb][fgs]overlay=(W-w)/2:${fitPl.gameY},setsar=1[base]`);
    t.push({ dimension: 'reframe_9x16', applied: true, detail: /^#[0-9a-f]{6}$/i.test(o.bgColor ?? '') ? `fit on solid colour ${o.bgColor}` : fz < 0.99 ? `fit with blurred background, sides trimmed to ${Math.round(fz * 100)}% width (bigger picture)` : 'fit with blurred background (no subject cropped)' });
  } else {
    // Crop to 9:16 window around subject centre, then scale. Window width = inH*9/16.
    const cx = Math.min(0.95, Math.max(0.05, o.cropXFrac ?? 0.5));
    const cw = `trunc(ih*${o.outW}/${o.outH}/2)*2`;
    const xe = o.cropTrack && o.cropTrack.length >= 3 ? `(${trackExpr(o.cropTrack.map(([t, v]) => [t - CROP_LEAD_SEC, Math.min(0.95, Math.max(0.05, v))] as [number, number]))})` : cx.toFixed(3);
    parts.push(`[${inLabel}]crop=w=${cw}:h=ih:x='max(0,min(iw-ow,iw*${xe}-ow/2))':y=0,scale=${o.outW}:${o.outH}:flags=lanczos,setsar=1[base]`);
    t.push({ dimension: 'reframe_9x16', applied: true, detail: o.cropTrack && o.cropTrack.length >= 3 ? `speaker-follow crop (${o.cropTrack.length} keyframes, active speaker by mouth motion)` : `center-crop around x=${cx.toFixed(2)}${o.cropXFrac === undefined ? ' (no face tracking: centered)' : ' (face-tracked)'}` });
  }

  return { parts, treatments: t };
}

export function buildVideoGraph(o: VideoGraphOpts): { graph: string; treatments: Treatment[] } {
  const t: Treatment[] = [];
  const g = gradeFor(o.mood);
  const parts: string[] = [];
  let inLab = '0:v'; if (o.deinterlace) { parts.push(`[0:v]yadif=mode=0:parity=-1:deint=0[dv]`); inLab = 'dv'; t.push({ dimension: 'deinterlace', applied: true, detail: 'interlaced source (TV footage): yadif removes the horizontal comb lines' }); }
  const rf = reframeParts(o, inLab); parts.push(...rf.parts); t.push(...rf.treatments);

  let cur = 'base'; let n = 0;
  const chain = (f: string) => { const nx = `v${n++}`; parts.push(`[${cur}]${f}[${nx}]`); cur = nx; };

  const punch = o.punch ?? [];
  if (o.zoom || punch.length || (o.closeups?.length ?? 0)) {
    const frames = Math.max(1, Math.round(o.duration * o.fps));
    chain(`fps=${o.fps},zoompan=z='${zoomExpr(frames, o.fps, o.zoom, punch, o.closeups ?? [])}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${o.outW}x${o.outH}:fps=${o.fps}`);
    t.push({ dimension: 'dynamic_zoom', applied: o.zoom, detail: o.zoom ? 'slow push-in to 112%' : 'disabled' });
  } else t.push({ dimension: 'dynamic_zoom', applied: false, detail: 'disabled' });
  if (o.closeups?.length) t.push({ dimension: 'closeup_inserts', applied: true, detail: `held +16% close-ups from the clip's own footage at ${o.closeups.map((c) => c.start.toFixed(1) + '-' + c.end.toFixed(1) + 's').join(', ')}` });
  t.push(punch.length ? { dimension: 'beat_effects', applied: true, detail: `punch-zoom (+6%, 0.4s) at audio peaks: ${punch.map((x) => x.toFixed(1) + 's').join(', ')}` } : { dimension: 'beat_effects', applied: false, detail: 'no strong audio peaks found (or disabled)' });

  chain(g.eq); chain(g.balance);
  t.push({ dimension: 'color_grade', applied: true, detail: `${o.mood}: ${g.detail}` });
  t.push({ dimension: 'contrast_exposure', applied: true, detail: 'eq contrast/saturation/brightness per mood' });
  chain('unsharp=5:5:0.6:5:5:0.0'); t.push({ dimension: 'sharpen', applied: true, detail: 'mild luma unsharp' });
  chain('vignette=PI/5'); t.push({ dimension: 'vignette', applied: true, detail: 'soft vignette' });

  if (o.glow) {
    const a = `v${n++}`; const b = `v${n++}`; const c = `v${n++}`;
    parts.push(`[${cur}]split=2[${a}][${b}]`);
    parts.push(`[${b}]scale=iw/4:ih/4:flags=bilinear,gblur=sigma=4.5,eq=brightness=-0.15,scale=${o.outW}:${o.outH}:flags=bicubic,format=yuv420p[${c}]`); // blur at 1/4 size (same look, a fraction of the cost)
    const out = `v${n++}`;
    screenBlendLuma(parts, a, c, out, 0.28);
    cur = out; t.push({ dimension: 'glow', applied: true, detail: 'soft bloom (screen blend, 28%)' });
  } else t.push({ dimension: 'glow', applied: false, detail: 'disabled' });

  if (o.vfx) {
    t.push(...addVfx({ ...o.vfx, w: o.outW, h: o.outH, fps: o.fps, duration: o.duration, mood: o.mood }, parts, chain, () => cur, (l) => { cur = l; }, () => n++));
  } else for (const d of ['cinematic_lut', 'film_grain', 'particles', 'light_leak', 'flash_transition', 'progress_bar']) t.push({ dimension: d, applied: false, detail: 'disabled' });

  if (o.fade) {
    chain(`fade=t=out:st=${Math.max(0, o.duration - 0.3).toFixed(2)}:d=0.3`); // no fade-in from black: the first frame is what the Shorts feed/thumbnail shows
    t.push({ dimension: 'fade_transition', applied: true, detail: 'out fade (first frame stays visible)' });
  } else t.push({ dimension: 'fade_transition', applied: false, detail: 'disabled' });

  if (o.assPath) {
    chain(`subtitles='${escFilterPath(o.assPath)}'${o.fontsDir ? `:fontsdir='${escFilterPath(o.fontsDir)}'` : ''}`);
    t.push({ dimension: 'captions', applied: true, detail: 'ASS animated captions (approx. word timing)' });
    t.push({ dimension: 'title_animation', applied: true, detail: 'pop-in title overlay' });
  } else {
    t.push({ dimension: 'captions', applied: false, detail: 'no transcript available (nothing fabricated)' });
    t.push({ dimension: 'title_animation', applied: false, detail: 'no title overlay' });
  }
  chain('format=yuv420p');
  if (o.speed && o.speed > 1) chain(`setpts=PTS/${o.speed}`);
  return { graph: parts.join(';') + `;[${cur}]null[vout]`, treatments: t };
}

export const SPEEDS = [1, 1.05, 1.06, 1.07, 1.08, 1.09, 1.1] as const;
/** Only the six allowed speeds (or 1 = off) are ever used; anything else (a range, 1.5, text) becomes 1. */
export const normSpeed = (x: unknown): number => { const n = Number(x); return SPEEDS.find((s) => Math.abs(s - n) < 0.0001) ?? 1; };
export interface AudioGraphOpts { speed?: number; hasAudio: boolean; targetLufs: number; music?: boolean; musicVolume?: number; duration: number; /** synthesised (no files, no licence issue) hook whoosh + emphasis pops, clip-relative seconds */ sfx?: { whoosh: number[]; pop: number[]; volume?: number } }

export function buildAudioGraph(o: AudioGraphOpts): { graph: string | null; treatments: Treatment[] } {
  const t: Treatment[] = [];
  if (!o.hasAudio) {
    for (const d of ['voice_enhance', 'loudness_norm', 'noise_reduction', 'music_ducking']) t.push({ dimension: d, applied: false, detail: 'source has no audio' });
    return { graph: null, treatments: t };
  }
  const voice = `[0:a]highpass=f=80,afftdn=nr=12:nf=-40,acompressor=threshold=-18dB:ratio=3:attack=5:release=120,equalizer=f=3000:t=q:w=1.2:g=2`;
  t.push({ dimension: 'voice_enhance', applied: true, detail: 'highpass + compressor + presence EQ' });
  t.push({ dimension: 'noise_reduction', applied: true, detail: 'afftdn nr=12dB' });
  const fade = `afade=t=in:st=0:d=0.1,afade=t=out:st=${Math.max(0, o.duration - 0.3).toFixed(2)}:d=0.3`;
  const sv = Math.min(1, Math.max(0.05, o.sfx?.volume ?? 0.35));
  const ev: string[] = [];
  for (const w of (o.sfx?.whoosh ?? []).slice(0, 4)) ev.push(`anoisesrc=d=0.5:c=pink:a=0.8:r=48000,highpass=f=500,lowpass=f=5500,afade=t=in:st=0:d=0.25,afade=t=out:st=0.25:d=0.25,adelay=${Math.max(0, Math.round(w * 1000))}:all=1,volume=${sv.toFixed(2)}`);
  for (const q of (o.sfx?.pop ?? []).slice(0, 6)) ev.push(`sine=f=620:d=0.12:r=48000,afade=t=out:st=0:d=0.12,adelay=${Math.max(0, Math.round(q * 1000))}:all=1,volume=${(sv * 0.8).toFixed(2)}`);
  const head = ev.length ? `${voice}[vx];${ev.map((e, i) => `${e}[sx${i}]`).join(';')};[vx]${ev.map((_, i) => `[sx${i}]`).join('')}amix=inputs=${ev.length + 1}:duration=first:normalize=0[vsx];[vsx]` : `${voice},`;
  if (ev.length) t.push({ dimension: 'sound_effects', applied: true, detail: `${o.sfx?.whoosh.length ?? 0} whoosh + ${o.sfx?.pop.length ?? 0} pop (synthesised, copyright-free)` });
  let g: string;
  if (o.music) {
    g = `${head}asplit=2[vo][sc];[1:a]volume=${Math.min(1, Math.max(0.02, o.musicVolume ?? 0.18)).toFixed(2)},aloop=loop=-1:size=2e9,atrim=0:${o.duration.toFixed(2)}[m];[m][sc]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=300[md];[vo][md]amix=inputs=2:duration=first:normalize=0,loudnorm=I=${o.targetLufs}:TP=-1.5:LRA=11,${fade}${o.speed && o.speed > 1 ? `,atempo=${o.speed}` : ''}[aout]`;
    t.push({ dimension: 'music_ducking', applied: true, detail: 'authorized BGM ducked under voice (sidechain)' });
  } else {
    g = `${head}loudnorm=I=${o.targetLufs}:TP=-1.5:LRA=11,${fade}${o.speed && o.speed > 1 ? `,atempo=${o.speed}` : ''}[aout]`;
    t.push({ dimension: 'music_ducking', applied: false, detail: 'no authorized music file in assets/music' });
  }
  t.push({ dimension: 'loudness_norm', applied: true, detail: `loudnorm I=${o.targetLufs} LUFS TP=-1.5` });
  return { graph: g, treatments: t };
}

/** Coverage across ALL known dimensions incl. unimplemented ones (speed_ramp, beat_effects count as not applied). */
export function treatmentCoverage(all: Treatment[]): { applied: number; total: number; coverage: number; notApplied: string[] } {
  const by = new Map(all.map((x) => [x.dimension, x.applied]));
  let applied = 0; const notApplied: string[] = [];
  for (const d of DIMENSIONS) { if (by.get(d)) applied++; else notApplied.push(d); }
  return { applied, total: DIMENSIONS.length, coverage: +(applied / DIMENSIONS.length).toFixed(3), notApplied };
}

/** ffmpeg rejects filter expressions longer than ~4 KB, so keyframes are thinned until the expression is under MAX_EXPR chars. */
const MAX_EXPR = 3600;
const num = (x: number): string => String(+x.toPrecision(5));
/**
 * ffmpeg expression for a smooth value over time t from [[t,v],...] keyframes (held flat before/after). Used for the speaker-follow crop.
 * Each segment is a cubic Hermite curve (Catmull-Rom tangents, zeroed at local extremes so the camera EASES into every direction change and never overshoots),
 * written as v0 + x*(c1 + x*(c2 + x*c3)) with x = t - t0, so the camera glides through keyframes instead of kinking. `smooth:false` gives the old piecewise-linear form.
 */
export function trackExpr(track: [number, number][], key = 't', smooth = true): string {
  let pts = track;
  const build = (): string => {
    let e = num(pts[pts.length - 1]![1]);
    const n = pts.length, m: number[] = pts.map((_, i) => {
      if (!smooth || i === 0 || i === n - 1) return 0;
      const a = pts[i - 1]!, b = pts[i]!, c = pts[i + 1]!, s0 = (b[1] - a[1]) / Math.max(0.05, b[0] - a[0]), s1 = (c[1] - b[1]) / Math.max(0.05, c[0] - b[0]);
      return s0 * s1 <= 0 ? 0 : (c[1] - a[1]) / Math.max(0.1, c[0] - a[0]); // extreme -> ease to a stop; otherwise Catmull-Rom slope
    });
    for (let i = n - 2; i >= 0; i--) {
      const [t0, v0] = pts[i]!, [t1, v1] = pts[i + 1]!; const dt = Math.max(0.05, t1 - t0), d = v1 - v0;
      const seg = smooth
        ? (() => { const M0 = m[i]! * dt, M1 = m[i + 1]! * dt, x = `(${key}-${num(t0)})`; return `${num(v0)}+${x}*(${num(M0 / dt)}+${x}*(${num((3 * d - 2 * M0 - M1) / (dt * dt))}+${x}*${num((M0 + M1 - 2 * d) / (dt * dt * dt))}))`; })()
        : `${num(v0)}+(${num(d)})*(${key}-${num(t0)})/${num(dt)}`;
      e = `if(lt(${key},${num(t1)}),${seg},${e})`;
    }
    return `if(lt(${key},${num(pts[0]![0])}),${num(pts[0]![1])},${e})`;
  };
  let out = build();
  while (out.length > MAX_EXPR && pts.length > 4) { pts = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1); out = build(); }
  return out;
}
