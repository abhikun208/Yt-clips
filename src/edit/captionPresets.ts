// Original caption presets. Inspired by common short-form caption *categories* (tags like Bold, Build, Caps, Box, Karaoke, Glow,
// Outline, Chip, Typewriter, One-word). These are NOT copies of any third-party template or asset.

export type Mode = 'highlight' | 'build' | 'one' | 'karaoke' | 'type';
export type Position = 'bottom' | 'center' | 'top';
export interface Palette { id: string; name: string; base: string; active: string; upcoming: string; outline: string; box: string; emphasis: string }
export interface BaseStyle {
  id: string; name: string; tags: string[]; mode: Mode; position: Position; sizePct: number; caps: boolean; wordsPerChunk: number;
  outlinePct: number; shadowPct: number; box: boolean; glow: boolean; pop: number; showUpcoming: boolean; fontStyle: 'bold' | 'regular'; underline?: boolean;
  /** Display font (Latin text only; falls back to the normal font when not installed/bundled). */ font?: string;
}
export interface Preset extends BaseStyle { presetId: string; label: string; palette: Palette }

export const PALETTES: Palette[] = [
  { id: 'sun', name: 'Sun', base: '#FFFFFF', active: '#FFE600', upcoming: '#9A9A9A', outline: '#000000', box: '#000000', emphasis: '#FF4D4D' },
  { id: 'coral', name: 'Coral', base: '#FFFFFF', active: '#FF6B5E', upcoming: '#8E8E8E', outline: '#000000', box: '#111111', emphasis: '#FFE600' },
  { id: 'mint', name: 'Mint', base: '#FFFFFF', active: '#3DFFB0', upcoming: '#8A9A94', outline: '#00201A', box: '#00201A', emphasis: '#FFE600' },
  { id: 'sky', name: 'Sky', base: '#FFFFFF', active: '#4FC3FF', upcoming: '#8A97A3', outline: '#001A2E', box: '#001A2E', emphasis: '#FFE600' },
  { id: 'magenta', name: 'Magenta', base: '#FFFFFF', active: '#FF3DCB', upcoming: '#9A8A96', outline: '#2A0020', box: '#2A0020', emphasis: '#FFE600' },
  { id: 'fire', name: 'Fire', base: '#FFFFFF', active: '#FF7A00', upcoming: '#9A8878', outline: '#2B0A00', box: '#2B0A00', emphasis: '#FFE600' },
  { id: 'neon', name: 'Neon', base: '#E8FBFF', active: '#00F0FF', upcoming: '#7F9AA0', outline: '#001A22', box: '#001A22', emphasis: '#FF3DCB' },
  { id: 'violet', name: 'Violet', base: '#FFFFFF', active: '#B388FF', upcoming: '#968FA8', outline: '#150A2B', box: '#150A2B', emphasis: '#FFE600' },
  { id: 'lime', name: 'Lime', base: '#FFFFFF', active: '#B6FF00', upcoming: '#8F9A78', outline: '#0F1A00', box: '#0F1A00', emphasis: '#FF4D4D' },
  { id: 'paper', name: 'Paper', base: '#111111', active: '#E10600', upcoming: '#8A8A8A', outline: '#FFFFFF', box: '#FFFFFF', emphasis: '#E10600' },
  { id: 'mono', name: 'Mono', base: '#E6E6E6', active: '#FFFFFF', upcoming: '#808080', outline: '#000000', box: '#000000', emphasis: '#FFE600' },
  { id: 'gold', name: 'Gold', base: '#FFF4D6', active: '#FFB800', upcoming: '#A39A82', outline: '#2B1A00', box: '#2B1A00', emphasis: '#FF4D4D' },
];

export const BASES: BaseStyle[] = [
  { id: 'classic', name: 'Classic', tags: ['Bold', 'Outline'], mode: 'highlight', position: 'bottom', sizePct: 4.2, caps: false, wordsPerChunk: 3, outlinePct: 0.45, shadowPct: 0.2, box: false, glow: false, pop: 112, showUpcoming: true, fontStyle: 'bold' },
  { id: 'build', name: 'Build', tags: ['Bold', 'Build', 'Caps'], mode: 'build', position: 'center', sizePct: 4.6, caps: true, wordsPerChunk: 4, outlinePct: 0.5, shadowPct: 0.2, box: false, glow: false, pop: 108, showUpcoming: false, fontStyle: 'bold' },
  { id: 'build-grey', name: 'Build Grey-Ahead', tags: ['Build', 'Caps'], mode: 'build', position: 'center', sizePct: 4.4, caps: true, wordsPerChunk: 4, outlinePct: 0.45, shadowPct: 0.2, box: false, glow: false, pop: 106, showUpcoming: true, fontStyle: 'bold' },
  { id: 'one-word', name: 'One Word', tags: ['Bold', 'Caps'], mode: 'one', position: 'center', sizePct: 8.5, caps: true, wordsPerChunk: 1, outlinePct: 0.7, shadowPct: 0.3, box: false, glow: false, pop: 118, showUpcoming: false, fontStyle: 'bold' },
  { id: 'mega', name: 'Mega', tags: ['Bold', 'Caps', 'Outline'], mode: 'one', position: 'center', sizePct: 11, caps: true, wordsPerChunk: 1, outlinePct: 1.0, shadowPct: 0.4, box: false, glow: false, pop: 125, showUpcoming: false, fontStyle: 'bold' },
  { id: 'karaoke', name: 'Karaoke', tags: ['Karaoke', 'Bold'], mode: 'karaoke', position: 'bottom', sizePct: 4.2, caps: false, wordsPerChunk: 4, outlinePct: 0.45, shadowPct: 0.2, box: false, glow: false, pop: 100, showUpcoming: true, fontStyle: 'bold' },
  { id: 'chip', name: 'Chip', tags: ['Box', 'Chip'], mode: 'highlight', position: 'bottom', sizePct: 4.0, caps: false, wordsPerChunk: 3, outlinePct: 0.9, shadowPct: 0, box: true, glow: false, pop: 108, showUpcoming: true, fontStyle: 'bold' },
  { id: 'glow', name: 'Glow', tags: ['Glow', 'Outline'], mode: 'highlight', position: 'bottom', sizePct: 4.2, caps: false, wordsPerChunk: 3, outlinePct: 0.35, shadowPct: 0, box: false, glow: true, pop: 110, showUpcoming: true, fontStyle: 'bold' },
  { id: 'hard-shadow', name: 'Hard Shadow', tags: ['Bold', 'Shadow'], mode: 'highlight', position: 'bottom', sizePct: 4.4, caps: true, wordsPerChunk: 3, outlinePct: 0.1, shadowPct: 0.7, box: false, glow: false, pop: 108, showUpcoming: true, fontStyle: 'bold' },
  { id: 'typewriter', name: 'Typewriter', tags: ['Typewriter'], mode: 'type', position: 'bottom', sizePct: 3.8, caps: false, wordsPerChunk: 5, outlinePct: 0.35, shadowPct: 0.15, box: false, glow: false, pop: 100, showUpcoming: false, fontStyle: 'regular' },
  { id: 'pop-top', name: 'Pop Top', tags: ['Bold', 'Caps'], mode: 'highlight', position: 'top', sizePct: 4.4, caps: true, wordsPerChunk: 2, outlinePct: 0.5, shadowPct: 0.2, box: false, glow: false, pop: 125, showUpcoming: true, fontStyle: 'bold' },
  { id: 'minimal', name: 'Minimal', tags: ['Clean'], mode: 'highlight', position: 'bottom', sizePct: 3.4, caps: false, wordsPerChunk: 5, outlinePct: 0.25, shadowPct: 0.15, box: false, glow: false, pop: 100, showUpcoming: true, fontStyle: 'regular' },
  // More original layouts (same categories as common short-form caption tools: headline, lower-third, underline, magazine, sticker, neon, bounce ...)
  { id: 'headline', name: 'Headline', tags: ['Bold', 'Caps'], mode: 'highlight', position: 'top', sizePct: 5.2, caps: true, wordsPerChunk: 3, outlinePct: 0.55, shadowPct: 0.25, box: false, glow: false, pop: 110, showUpcoming: false, fontStyle: 'bold' },
  { id: 'lower-third', name: 'Lower Third', tags: ['Box', 'Clean'], mode: 'highlight', position: 'bottom', sizePct: 3.3, caps: false, wordsPerChunk: 6, outlinePct: 0.8, shadowPct: 0, box: true, glow: false, pop: 100, showUpcoming: false, fontStyle: 'regular' },
  { id: 'underline', name: 'U-line', tags: ['Bold', 'Underline'], mode: 'highlight', position: 'bottom', sizePct: 4.2, caps: false, wordsPerChunk: 3, outlinePct: 0.45, shadowPct: 0.2, box: false, glow: false, pop: 108, showUpcoming: true, fontStyle: 'bold', underline: true },
  { id: 'magazine', name: 'Magazine', tags: ['Build', 'Clean'], mode: 'build', position: 'center', sizePct: 5.6, caps: false, wordsPerChunk: 3, outlinePct: 0.3, shadowPct: 0.35, box: false, glow: false, pop: 104, showUpcoming: false, fontStyle: 'regular' },
  { id: 'sticker', name: 'Sticker', tags: ['Box', 'Caps', 'One-word'], mode: 'one', position: 'center', sizePct: 7.5, caps: true, wordsPerChunk: 1, outlinePct: 1.2, shadowPct: 0, box: true, glow: false, pop: 120, showUpcoming: false, fontStyle: 'bold' },
  { id: 'neon-one', name: 'Neon One', tags: ['Glow', 'Caps', 'One-word'], mode: 'one', position: 'center', sizePct: 9, caps: true, wordsPerChunk: 1, outlinePct: 0.4, shadowPct: 0, box: false, glow: true, pop: 118, showUpcoming: false, fontStyle: 'bold' },
  { id: 'triple', name: 'Triple Line', tags: ['Build', 'Multiline'], mode: 'build', position: 'bottom', sizePct: 3.4, caps: false, wordsPerChunk: 9, outlinePct: 0.4, shadowPct: 0.2, box: false, glow: false, pop: 100, showUpcoming: false, fontStyle: 'bold' },
  { id: 'bounce', name: 'Bounce', tags: ['Bold', 'Caps', 'Pop'], mode: 'highlight', position: 'center', sizePct: 5.4, caps: true, wordsPerChunk: 2, outlinePct: 0.6, shadowPct: 0.3, box: false, glow: false, pop: 138, showUpcoming: false, fontStyle: 'bold' },
  { id: 'big-box', name: 'Big Box', tags: ['Box', 'Build', 'Caps'], mode: 'build', position: 'center', sizePct: 5.0, caps: true, wordsPerChunk: 3, outlinePct: 1.1, shadowPct: 0, box: true, glow: false, pop: 108, showUpcoming: false, fontStyle: 'bold' },
  { id: 'shout-top', name: 'Shout Top', tags: ['One-word', 'Caps', 'Top'], mode: 'one', position: 'top', sizePct: 9, caps: true, wordsPerChunk: 1, outlinePct: 0.8, shadowPct: 0.3, box: false, glow: false, pop: 125, showUpcoming: false, fontStyle: 'bold' },
  { id: 'karaoke-box', name: 'Karaoke Box', tags: ['Karaoke', 'Box'], mode: 'karaoke', position: 'bottom', sizePct: 4.0, caps: false, wordsPerChunk: 4, outlinePct: 0.9, shadowPct: 0, box: true, glow: false, pop: 100, showUpcoming: true, fontStyle: 'bold' },
  { id: 'cinema', name: 'Cinema', tags: ['Clean', 'Subtitle'], mode: 'highlight', position: 'bottom', sizePct: 3.6, caps: false, wordsPerChunk: 7, outlinePct: 0.3, shadowPct: 0.5, box: false, glow: false, pop: 100, showUpcoming: false, fontStyle: 'regular' },
  // Viral-style layouts (original; bundled OFL display fonts Anton / Bebas Neue)
  { id: 'impact', name: 'Impact', tags: ['Bold', 'Caps', 'Viral'], mode: 'highlight', position: 'center', sizePct: 6.2, caps: true, wordsPerChunk: 2, outlinePct: 0.7, shadowPct: 0.4, box: false, glow: false, pop: 128, showUpcoming: false, fontStyle: 'regular', font: 'Anton' },
  { id: 'mega-anton', name: 'Mega Anton', tags: ['One-word', 'Caps', 'Viral'], mode: 'one', position: 'center', sizePct: 12.5, caps: true, wordsPerChunk: 1, outlinePct: 1.0, shadowPct: 0.5, box: false, glow: false, pop: 130, showUpcoming: false, fontStyle: 'regular', font: 'Anton' },
  { id: 'bebas-build', name: 'Bebas Build', tags: ['Build', 'Caps', 'Clean'], mode: 'build', position: 'center', sizePct: 7.2, caps: true, wordsPerChunk: 3, outlinePct: 0.55, shadowPct: 0.3, box: false, glow: false, pop: 108, showUpcoming: true, fontStyle: 'regular', font: 'Bebas Neue' },
  { id: 'bebas-lower', name: 'Bebas Lower', tags: ['Caps', 'Clean', 'Lower'], mode: 'highlight', position: 'bottom', sizePct: 6.0, caps: true, wordsPerChunk: 3, outlinePct: 0.5, shadowPct: 0.3, box: false, glow: false, pop: 112, showUpcoming: true, fontStyle: 'regular', font: 'Bebas Neue' },
  { id: 'anton-box', name: 'Anton Box', tags: ['Box', 'Caps', 'Viral'], mode: 'highlight', position: 'center', sizePct: 5.6, caps: true, wordsPerChunk: 2, outlinePct: 1.1, shadowPct: 0, box: true, glow: false, pop: 120, showUpcoming: false, fontStyle: 'regular', font: 'Anton' },
  { id: 'anton-glow', name: 'Anton Glow', tags: ['Glow', 'Caps', 'Viral'], mode: 'one', position: 'center', sizePct: 10.5, caps: true, wordsPerChunk: 1, outlinePct: 0.4, shadowPct: 0, box: false, glow: true, pop: 125, showUpcoming: false, fontStyle: 'regular', font: 'Anton' },
  { id: 'poppins-black', name: 'Poppins Black', tags: ['Bold', 'Caps', 'Viral'], mode: 'highlight', position: 'bottom', sizePct: 4.8, caps: true, wordsPerChunk: 3, outlinePct: 0.6, shadowPct: 0.35, box: false, glow: false, pop: 118, showUpcoming: true, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'story', name: 'Story', tags: ['Clean', 'Build'], mode: 'build', position: 'bottom', sizePct: 4.0, caps: false, wordsPerChunk: 5, outlinePct: 0.3, shadowPct: 0.5, box: false, glow: false, pop: 100, showUpcoming: false, fontStyle: 'bold' },
  { id: 'hormozi-1', name: 'Hormozi 1', tags: ['Bold','Caps','Viral'], mode: 'highlight', position: 'center', sizePct: 5.4, caps: true, wordsPerChunk: 3, outlinePct: 0.9, shadowPct: 0.3, box: false, glow: false, pop: 118, showUpcoming: false, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'hormozi-2', name: 'Hormozi 2', tags: ['Bold','Caps','Viral'], mode: 'highlight', position: 'center', sizePct: 6.0, caps: true, wordsPerChunk: 2, outlinePct: 1.0, shadowPct: 0.35, box: false, glow: false, pop: 124, showUpcoming: false, fontStyle: 'regular', font: 'Anton' },
  { id: 'hormozi-3', name: 'Hormozi 3', tags: ['Bold','Caps','Build'], mode: 'build', position: 'center', sizePct: 5.6, caps: true, wordsPerChunk: 3, outlinePct: 0.9, shadowPct: 0.3, box: false, glow: false, pop: 112, showUpcoming: false, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'cleancut', name: 'Cleancut', tags: ['Clean','Minimal'], mode: 'highlight', position: 'bottom', sizePct: 3.8, caps: false, wordsPerChunk: 4, outlinePct: 0.25, shadowPct: 0.5, box: false, glow: false, pop: 104, showUpcoming: true, fontStyle: 'bold' },
  { id: 'dynamic', name: 'Dynamic', tags: ['Bold','Karaoke','Viral'], mode: 'karaoke', position: 'center', sizePct: 5.0, caps: true, wordsPerChunk: 3, outlinePct: 0.8, shadowPct: 0.3, box: false, glow: false, pop: 122, showUpcoming: true, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'hormozi-classic', name: 'Hormozi Classic', tags: ['Bold','Caps','Outline'], mode: 'highlight', position: 'bottom', sizePct: 5.0, caps: true, wordsPerChunk: 3, outlinePct: 1.0, shadowPct: 0.4, box: false, glow: false, pop: 115, showUpcoming: false, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'hormozi-glow', name: 'Hormozi Glow', tags: ['Bold','Caps','Glow'], mode: 'highlight', position: 'center', sizePct: 5.4, caps: true, wordsPerChunk: 3, outlinePct: 0.6, shadowPct: 0, box: false, glow: true, pop: 118, showUpcoming: false, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'hormozi-green', name: 'Hormozi Green', tags: ['Bold','Caps','Viral'], mode: 'highlight', position: 'center', sizePct: 5.6, caps: true, wordsPerChunk: 2, outlinePct: 0.9, shadowPct: 0.3, box: false, glow: false, pop: 120, showUpcoming: false, fontStyle: 'regular', font: 'Anton' },
  { id: 'pop-highlight', name: 'Pop Highlight', tags: ['Bold','Pop','Viral'], mode: 'highlight', position: 'center', sizePct: 5.2, caps: true, wordsPerChunk: 3, outlinePct: 0.7, shadowPct: 0.3, box: false, glow: false, pop: 135, showUpcoming: true, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'neon-burst', name: 'Neon Burst', tags: ['Neon','Glow','One-word'], mode: 'one', position: 'center', sizePct: 9.5, caps: true, wordsPerChunk: 1, outlinePct: 0.35, shadowPct: 0, box: false, glow: true, pop: 140, showUpcoming: false, fontStyle: 'regular', font: 'Anton' },
  { id: 'pill-box', name: 'Pill Box', tags: ['Box','Chip','Clean'], mode: 'highlight', position: 'bottom', sizePct: 4.4, caps: false, wordsPerChunk: 3, outlinePct: 1.2, shadowPct: 0, box: true, glow: false, pop: 110, showUpcoming: true, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'bounce-in', name: 'Bounce In', tags: ['Bounce','Pop','Build'], mode: 'build', position: 'center', sizePct: 5.4, caps: true, wordsPerChunk: 3, outlinePct: 0.7, shadowPct: 0.3, box: false, glow: false, pop: 150, showUpcoming: false, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'slide-in', name: 'Slide In', tags: ['Build','Clean'], mode: 'build', position: 'bottom', sizePct: 4.2, caps: false, wordsPerChunk: 4, outlinePct: 0.4, shadowPct: 0.4, box: false, glow: false, pop: 100, showUpcoming: false, fontStyle: 'bold' },
  { id: 'stack-reveal', name: 'Stack Reveal', tags: ['Build','Caps','Stack'], mode: 'build', position: 'center', sizePct: 6.4, caps: true, wordsPerChunk: 2, outlinePct: 0.8, shadowPct: 0.3, box: false, glow: false, pop: 110, showUpcoming: false, fontStyle: 'regular', font: 'Anton' },
  { id: 'bounce-pill', name: 'Bounce Pill', tags: ['Box','Bounce','Chip'], mode: 'highlight', position: 'center', sizePct: 4.8, caps: true, wordsPerChunk: 2, outlinePct: 1.2, shadowPct: 0, box: true, glow: false, pop: 145, showUpcoming: false, fontStyle: 'bold', font: 'Poppins Black' },
  { id: 'slide-gradient', name: 'Slide Gradient', tags: ['Build','Glow','Clean'], mode: 'build', position: 'bottom', sizePct: 4.4, caps: false, wordsPerChunk: 4, outlinePct: 0.35, shadowPct: 0.3, box: false, glow: true, pop: 104, showUpcoming: false, fontStyle: 'bold' },
];

export const PRESETS: Preset[] = BASES.flatMap((b) => PALETTES.map((p) => ({ ...b, presetId: `${b.id}-${p.id}`, label: `${b.name} · ${p.name}`, palette: p })));
export const DEFAULT_PRESET = 'classic-sun';
export const getPreset = (id: string): Preset | undefined => PRESETS.find((p) => p.presetId === id);

// ---- Script handling (Hindi/Indian languages) ----
export type Script = 'latin' | 'devanagari' | 'tamil' | 'telugu' | 'bengali' | 'gujarati' | 'kannada' | 'malayalam' | 'gurmukhi' | 'odia' | 'arabic';
const RANGES: [Script, RegExp][] = [
  ['devanagari', /[ऀ-ॿ]/g], ['bengali', /[ঀ-৿]/g], ['gurmukhi', /[਀-੿]/g], ['gujarati', /[઀-૿]/g],
  ['odia', /[଀-୿]/g], ['tamil', /[஀-௿]/g], ['telugu', /[ఀ-౿]/g], ['kannada', /[ಀ-೿]/g], ['malayalam', /[ഀ-ൿ]/g], ['arabic', /[؀-ۿ]/g],
];
/** Dominant non-Latin script if it makes up >= 20% of letters, else 'latin'. */
export function detectScript(text: string): Script {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (!letters) return 'latin';
  let best: Script = 'latin'; let n = 0;
  for (const [s, re] of RANGES) { const c = (text.match(re) ?? []).length; if (c > n) { n = c; best = s; } }
  return n / letters >= 0.2 ? best : 'latin';
}
/** Font family candidates per script; the first one installed wins (see resolveFont). Install fonts-noto-core in Docker/VPS. */
export const SCRIPT_FONTS: Record<Script, string[]> = {
  latin: ['Poppins', 'Montserrat', 'Noto Sans', 'DejaVu Sans'],
  devanagari: ['Noto Sans Devanagari', 'Mukta', 'Hind', 'Lohit Devanagari', 'FreeSans', 'FreeSerif', 'DejaVu Sans'],
  tamil: ['Noto Sans Tamil', 'Lohit Tamil', 'FreeSerif', 'DejaVu Sans'], telugu: ['Noto Sans Telugu', 'Lohit Telugu', 'DejaVu Sans'],
  bengali: ['Noto Sans Bengali', 'Lohit Bengali', 'FreeSerif', 'DejaVu Sans'], gujarati: ['Noto Sans Gujarati', 'Lohit Gujarati', 'FreeSerif', 'DejaVu Sans'],
  kannada: ['Noto Sans Kannada', 'Lohit Kannada', 'DejaVu Sans'], malayalam: ['Noto Sans Malayalam', 'Lohit Malayalam', 'DejaVu Sans'],
  gurmukhi: ['Noto Sans Gurmukhi', 'Lohit Gurmukhi', 'FreeSerif', 'DejaVu Sans'], odia: ['Noto Sans Oriya', 'Lohit Odia', 'DejaVu Sans'],
  arabic: ['Noto Naskh Arabic', 'Noto Sans Arabic', 'DejaVu Sans'],
};

/**
 * Moment-type caption tuning: fast, loud content (gaming / action / crowd) gets +20% caption size and +20% animation speed;
 * calm talk (podcast / story / interview / education) gets slower animation. Everything else is unchanged.
 */
export function captionTuning(category: string | null | undefined): { sizeScale: number; animScale: number } {
  const c = String(category ?? '').toLowerCase();
  if (/gaming|action|crowd|sport|fight|stunt|chase/.test(c)) return { sizeScale: 1.2, animScale: 1.2 };
  if (/podcast|story|interview|talk|educat|lecture|advice|motiv/.test(c)) return { sizeScale: 1, animScale: 0.8 };
  return { sizeScale: 1, animScale: 1 };
}

/**
 * Gaming / action footage keeps its subject and HUD in the middle of the frame: centre-positioned caption presets are moved to the BOTTOM for it.
 * Presets that are already top/bottom, and every other category, are untouched (undefined = keep the preset's own position).
 */
export function defaultCaptionPosition(category: string | null | undefined, presetId: string | null | undefined): 'bottom' | undefined {
  if (!/gaming|action/i.test(String(category ?? ''))) return undefined;
  return getPreset(String(presetId ?? ''))?.position === 'center' ? 'bottom' : undefined;
}
