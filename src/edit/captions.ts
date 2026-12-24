import type { Cue, Word } from '../analysis/transcript.ts';
import { HOOK_WORDS } from '../analysis/keywords.ts';
import { getPreset, DEFAULT_PRESET, detectScript, SCRIPT_FONTS, type Preset, type Script } from './captionPresets.ts';

const hms = (t: number) => {
  const cs = Math.max(0, Math.round(t * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, '0')}:${String(Math.floor((cs % 6000) / 100)).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
/** '#RRGGBB' -> ASS '&HAABBGGRR' (alpha 00 = opaque). */
/** Amounts and numbers pop in the emphasis colour ("16 lakh", "₹30", "50%", "1v4"). */
const NUMBERISH = /\d|^(lakh|lakhs|crore|crores|million|billion|thousand|hazaar|rupees?|rs\.?|₹|\$)$/i;
export const assColor = (hex: string, alpha = 0): string => {
  const h = hex.replace('#', '');
  return `&H${alpha.toString(16).padStart(2, '0').toUpperCase()}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
};
const inl = (hex: string) => assColor(hex).replace('&H00', '&H') + '&'; // inline form &HBBGGRR&
/** Fit an on-screen title into the safe width: wrap to max 2 lines (WrapStyle 2 never wraps by itself), shrink the font if needed, trim at a word as the last resort. Returns ASS text (with \\N and an optional \\fs override). */
export function fitTitle(text: string, W: number, baseSize: number, minSize: number, margin = 140): string {
  const usable = W - margin, cw = 0.62; // average glyph width of a bold caps/latin font, in em
  let words = text.replace(/[\\{}]/g, '').replace(/\r?\n/g, ' ').trim().split(/\s+/).filter(Boolean); if (!words.length) return '';
  const wrap = (n: number): string[] => { const out: string[] = []; let cur = ''; for (const w of words) { if (cur && (cur + ' ' + w).length > n) { out.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; } if (cur) out.push(cur); return out; };
  for (let size = baseSize; size >= minSize; size -= Math.max(2, Math.round(baseSize * 0.06))) {
    const n = Math.floor(usable / (cw * size)); const lines = wrap(n); if (lines.length <= 2 && lines.every((l) => l.length <= n)) return (size < baseSize ? `{\\fs${size}}` : '') + lines.join('\\N');
  }
  const n = Math.floor(usable / (cw * minSize)); while (words.length > 1 && wrap(n).length > 2) words = words.slice(0, -1);
  const lines = wrap(n).slice(0, 2).map((l) => l.length > n ? l.slice(0, n - 1) + '…' : l); return `{\\fs${minSize}}` + lines.join('\\N');
}
const clean = (s: string) => s.replace(/[\\{}]/g, '').replace(/\r?\n/g, ' ').trim();

interface TWord { w: string; a: number; b: number }
export interface CaptionResult { ass: string; timing: 'measured' | 'approximate' | 'none'; font: string; script: Script; presetId: string; warnings: string[] }
export interface CaptionOpts {
  /** px from the TOP where the caption block starts (top-anchored, grows downward): puts captions directly under the main video; overrides position/lift */ anchorTop?: number;
  width: number; height: number; preset?: string; emphasis?: string[]; resolveFont?: (candidates: string[]) => string | undefined; titleColor?: string; cta?: string | null; sizeScale?: number; /** caption pop/fade speed multiplier (>1 = faster); default 1 */ animScale?: number; /** size multiplier applied on top of the base scale (moment-type tuning) */ sizeMul?: number; /** vertical position override (Ssemble-style 'adjust position'); default = the preset's own */ titleBar?: 'black' | 'white' | 'off'; position?: 'top' | 'center' | 'bottom'; /** fraction of the height to raise bottom captions (source has its own subtitles in the bottom band) */ lift?: number; /** short "PART 2/3" tag shown for the first ~3 s only (not on the title strip for the whole clip) */ partBadge?: string | null; /** false = remove . , ! ? ; : " from caption words (Ssemble-style 'remove punctuation') */ punctuation?: boolean;
}

/** Word timeline for the clip window. Uses real per-word timestamps when the cue has them; else splits by word length (approximate). */
export function timeWords(cues: Cue[], start: number, end: number): { words: TWord[]; timing: 'measured' | 'approximate' | 'none' } {
  const out: TWord[] = []; let measured = 0; let approx = 0;
  for (const c of cues) {
    if (c.end <= start || c.start >= end) continue;
    const real: Word[] | undefined = c.words?.length ? c.words : undefined;
    if (real) {
      for (const w of real) {
        const a = Math.max(w.start, start) - start, b = Math.min(w.end, end) - start;
        const t = clean(w.text); if (b > a && t) { out.push({ w: t, a, b }); measured++; }
      }
    } else {
      const s = Math.max(c.start, start) - start, e = Math.min(c.end, end) - start;
      const toks = clean(c.text).split(/\s+/).filter(Boolean); if (e <= s || !toks.length) continue;
      const total = toks.reduce((n, t) => n + t.length + 1, 0); let t0 = s;
      for (const t of toks) { const d = ((t.length + 1) / total) * (e - s); out.push({ w: t, a: t0, b: t0 + d }); t0 += d; approx++; }
    }
  }
  out.sort((x, y) => x.a - y.a);
  // Guarantee monotonic, non-overlapping words.
  for (let i = 1; i < out.length; i++) if (out[i]!.a < out[i - 1]!.b) out[i - 1]!.b = Math.max(out[i - 1]!.a + 0.03, out[i]!.a);
  return { words: out, timing: out.length === 0 ? 'none' : measured >= approx ? 'measured' : 'approximate' };
}

function chunkWords(words: TWord[], n: number): TWord[][] {
  const chunks: TWord[][] = []; let cur: TWord[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (cur.length && (cur.length >= n || w.a - prev!.b > 0.7 || /[.!?।]$/.test(prev!.w))) { chunks.push(cur); cur = []; }
    cur.push(w);
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

export function pickFont(script: Script, resolve?: CaptionOpts['resolveFont']): { font: string; warning?: string } {
  const cands = SCRIPT_FONTS[script];
  if (!resolve) return { font: cands[0]! };
  const f = resolve(cands);
  return f ? { font: f } : { font: cands[cands.length - 1]!, warning: `no installed font for ${script} script (tried ${cands.slice(0, 3).join(', ')}…): glyphs may be missing. Install fonts-noto-core.` };
}

/** Build a complete ASS document: styled word-synchronized captions + optional animated title. Pure function (no I/O). */
export function buildStyledAss(cues: Cue[], clipStart: number, clipEnd: number, title: string | null, o: CaptionOpts): CaptionResult {
  const warnings: string[] = [];
  let preset: Preset | undefined = getPreset(o.preset ?? DEFAULT_PRESET);
  if (!preset) { warnings.push(`unknown caption preset "${o.preset}", using ${DEFAULT_PRESET}`); preset = getPreset(DEFAULT_PRESET)!; }
  const tw = timeWords(cues, clipStart, clipEnd); const timing = tw.timing;
  const words = o.punctuation === false ? tw.words.map((x) => ({ ...x, w: x.w.replace(/[.,!?;:"“”।]+/g, '') })).filter((x) => x.w) : tw.words;
  const dur = clipEnd - clipStart;
  const script = detectScript(words.map((w) => w.w).join(' ') + ' ' + (title ?? ''));
  let f = pickFont(script, o.resolveFont); if (f.warning) warnings.push(f.warning);
  const H = o.height, p = o.position ? { ...preset, position: o.position } : preset, pal = p.palette;
  // Preset display font (Anton, Bebas Neue ...) only for Latin text and only when it is actually installed/bundled; otherwise keep the normal font.
  const dispFont = script === 'latin' && p.font && o.resolveFont ? o.resolveFont([p.font]) : undefined;
  if (dispFont) f = { font: dispFont };
  const SC = Math.min(2.4, Math.max(0.7, (o.sizeScale ?? Number(process.env.YT_CLIPS_CAPTION_SCALE ?? 1.9)) * (o.sizeMul ?? 1))); // owner: text was too small on a phone -> 25% bigger by default
  const size = Math.round((H * p.sizePct * SC) / 100), outline = Math.max(2, Math.round((H * p.outlinePct) / 100)), shadow = Math.round((H * p.shadowPct) / 100);
  const anchored = typeof o.anchorTop === 'number' && o.anchorTop > 0; const align = anchored ? 8 : p.position === 'bottom' ? 2 : p.position === 'center' ? 5 : 8;
  const marginV = anchored ? Math.min(Math.round(H * 0.86), Math.round(o.anchorTop!)) : p.position === 'bottom' ? Math.round(H * (0.2 + Math.min(0.2, Math.max(0, o.lift ?? 0)))) : p.position === 'top' ? Math.round(H * 0.16) : 0;
  const bold = p.fontStyle === 'bold' && !dispFont ? -1 : 0;
  const capStyle = p.mode === 'karaoke'
    ? { primary: pal.active, secondary: pal.base } : { primary: pal.base, secondary: pal.active };
  const borderStyle = p.box ? 3 : 1;
  const outColor = p.box ? assColor(pal.box, 0x30) : p.glow ? assColor(pal.active, 0x60) : assColor(pal.outline);
  const style = `Style: Cap,${f.font},${size},${assColor(capStyle.primary)},${assColor(capStyle.secondary)},${outColor},${assColor('#000000', 0x70)},${bold},0,${p.underline ? -1 : 0},0,100,100,0,0,${borderStyle},${p.glow ? Math.round(outline * 1.8) : outline},${shadow},${align},60,60,${marginV},1`;
  const tSize = Math.round(H * 0.036 * Math.min(2.4, Math.max(0.7, o.sizeScale ?? Number(process.env.YT_CLIPS_CAPTION_SCALE ?? 1.9))));
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${o.width}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${style}
Style: Title,${f.font},${tSize},${assColor(o.titleColor ?? pal.active)},${assColor(pal.active)},${assColor(pal.outline)},${assColor('#000000', 0x70)},-1,0,0,0,100,100,0,0,1,${Math.max(3, Math.round(H * 0.004))},3,8,60,60,${Math.round(H * 0.06)},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines: string[] = [];
  const bar = title && (o.titleBar ?? 'off') !== 'off' ? o.titleBar! : null; let barH = 0;
  if (bar) { // title strip glued to the top edge for the WHOLE clip: solid colour box + contrasting text, sized to the title (1-2 lines)
    const ft = fitTitle(title!, o.width, tSize, Math.round(H * 0.034), 56); const fs = Number(/\\fs(\d+)/.exec(ft)?.[1] ?? tSize); const nl = ft.split('\\N').length;
    barH = Math.round(nl * fs * 1.25 + H * 0.04); const bg = bar === 'black' ? '000000' : 'FFFFFF'; const fg = bar === 'black' ? '&H00FFFFFF&' : '&H00000000&';
    lines.push(`Dialogue: 0,${hms(0)},${hms(dur)},Title,,0,0,0,,{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\1c&H${bg}&\\1a&H00&}m 0 0 l ${o.width} 0 l ${o.width} ${barH} l 0 ${barH}{\\p0}`);
    lines.push(`Dialogue: 1,${hms(0)},${hms(dur)},Title,,0,0,0,,{\\an5\\pos(${Math.round(o.width / 2)},${Math.round(barH / 2 + H * 0.004)})\\bord0\\shad0\\1c${fg}}${ft}`);
  }
  if (o.partBadge) lines.push(`Dialogue: 2,${hms(0.15)},${hms(Math.min(3.2, dur))},Title,,0,0,0,,{\\fad(200,350)\\an8\\pos(${Math.round(o.width / 2)},${barH + Math.round(H * 0.018)})\\bord6\\1c&H0000E6FF&}${o.partBadge}`);
  if (o.cta && dur >= 6) lines.push(`Dialogue: 1,${hms(Math.max(0.5, dur - 3))},${hms(dur)},Title,,0,0,0,,{\\fad(250,200)${bar ? `\\an8\\pos(${Math.round(o.width / 2)},${barH + Math.round(H * 0.015)})` : ''}}${fitTitle(o.cta, o.width, tSize, Math.round(H * 0.026))}`);
  // owner Dec 23: no title strip on TOP (it covered the facecam). Owner Dec 24 ("kisi bhi clip me hook nahi dalta"): a SHORT hook line for the first ~2.6 s, in the lower blur/caption zone (never over the cam), instead.
  if (title && !bar && dur >= 4) { const hs = Math.round(H * 0.03); const ft = fitTitle(title, o.width, hs, Math.round(H * 0.022), 90); lines.push(`Dialogue: 1,${hms(0)},${hms(Math.min(2.6, dur - 1))},Title,,0,0,0,,{\\fad(150,300)\\an5\\pos(${Math.round(o.width / 2)},${Math.round(H * 0.672)})}${ft}`); }

  const emph = new Set([...HOOK_WORDS, ...(o.emphasis ?? [])].map((x) => x.toLowerCase()));
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const T = (s: string) => (p.caps ? s.toLocaleUpperCase() : s);
  // Per-word font fallback: a word whose script differs from the clip's dominant script (e.g. English inside Hindi) gets its own installed font via an inline \fn override.
  const wordFont = (w: string): string | null => { if (!/\p{L}/u.test(w)) return null; const sc = detectScript(w); if (sc === script) return null; const fx = pickFont(sc, o.resolveFont); return fx.warning || fx.font === f.font ? null : fx.font; };
  const F = (w: string) => { const fn = wordFont(w); const t = T(w); return fn ? `{\\fn${fn}}${t}{\\fn${f.font}}` : t; };
  const glow = p.glow ? '{\\blur5}' : '';
  const colorFor = (w: TWord, state: 'active' | 'spoken' | 'upcoming') => state === 'active' ? pal.active : state === 'upcoming' ? pal.upcoming : (emph.has(norm(w.w)) || NUMBERISH.test(w.w)) && norm(w.w) ? pal.emphasis : pal.base;
  const AN = Math.max(0.25, o.animScale ?? 1), ms = (n: number) => Math.max(10, Math.round(n / AN));
  const popTag = (pct: number) => (pct === 100 ? '' : `\\fscx100\\fscy100\\t(0,${ms(90)},\\fscx${pct}\\fscy${pct})\\t(${ms(90)},${ms(200)},\\fscx100\\fscy100)`);
  const render = (chunk: TWord[], k: number, upto: number, showUpcoming: boolean): string => chunk.slice(0, upto).map((w, i) => {
    const state = i === k ? 'active' : i < k ? 'spoken' : 'upcoming';
    if (state === 'upcoming' && !showUpcoming) return '';
    const tags = state === 'active' ? `{\\c${inl(colorFor(w, state))}${popTag(p.pop)}}` : `{\\c${inl(colorFor(w, state))}}`;
    return `${tags}${F(w.w)}`;
  }).filter(Boolean).join(' ');

  // WrapStyle 2 never wraps: a chunk wider than the screen is clipped at the edges (seen on the owner's TMKOC clip: "AEKDHAM CHAMKA AAGE" cut at the left). Split chunks so each fits the safe width.
  const maxChars = Math.max(8, Math.floor((o.width * 0.89) / ((p.caps ? 0.62 : 0.55) * size)));
  const chunks = chunkWords(words, p.wordsPerChunk).flatMap((ch) => { const out: TWord[][] = []; let cur: TWord[] = []; let len = 0; for (const w of ch) { const l = w.w.length + (cur.length ? 1 : 0); if (cur.length && len + l > maxChars) { out.push(cur); cur = []; len = 0; } cur.push(w); len += w.w.length + (cur.length > 1 ? 1 : 0); } if (cur.length) out.push(cur); return out; });
  chunks.forEach((chunk, ci) => {
    const nextStart = chunks[ci + 1]?.[0]?.a ?? Infinity;
    const last = chunk[chunk.length - 1]!;
    const chunkEnd = Math.min(nextStart - 0.02, last.b + 0.25, dur);
    if (p.mode === 'karaoke') {
      const parts = chunk.map((w, i) => `{\\kf${Math.max(1, Math.round(((chunk[i + 1]?.a ?? chunkEnd) - w.a) * 100))}}${F(w.w)}`).join(' ');
      lines.push(`Dialogue: 0,${hms(chunk[0]!.a)},${hms(Math.max(chunkEnd, chunk[0]!.a + 0.05))},Cap,,0,0,0,,${glow}{\\fad(40,0)}${parts}`);
      return;
    }
    chunk.forEach((w, k) => {
      const a = w.a; const b = k + 1 < chunk.length ? chunk[k + 1]!.a : Math.max(chunkEnd, w.a + 0.05);
      if (b - a < 0.03) return;
      let text: string;
      if (p.mode === 'one') text = `{\\fad(${ms(25)},0)\\c${inl(pal.active)}\\fscx70\\fscy70\\t(0,${ms(110)},\\fscx${p.pop}\\fscy${p.pop})\\t(${ms(110)},${ms(200)},\\fscx100\\fscy100)}${F(w.w)}`;
      else if (p.mode === 'type') text = chunk.slice(0, k + 1).map((x) => F(x.w)).join(' ');
      else if (p.mode === 'build') text = render(chunk, k, p.showUpcoming ? chunk.length : k + 1, p.showUpcoming);
      else text = render(chunk, k, chunk.length, true);
      lines.push(`Dialogue: 0,${hms(a)},${hms(b)},Cap,,0,0,0,,${glow}${text}`);
    });
  });
  return { ass: head + lines.join('\n') + '\n', timing, font: f.font, script, presetId: p.presetId, warnings };
}
