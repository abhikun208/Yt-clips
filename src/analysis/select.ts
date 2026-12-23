import type { Interval } from './signals.ts';
import type { Cue } from './transcript.ts';
import { textInRange, guessLanguage } from './transcript.ts';
import { scoreText } from './keywords.ts';
import { shortHash } from '../util/hash.ts';
import { sentencesFromCues, snapToSentences, hookScore, payoffScore, sentencesIn } from './textsignals.ts';
import type { ResolvedContentProfile } from '../content-profile.ts';
import { hasStrongGamingEvidence } from './profiles.ts';

export interface SelectParams { minSec: number; maxSec: number; targetSec: number; maxClips: number; minScore: number; maxOverlap: number; /** false = keep window starts as they are (default: skip dead air at the start) */ hookStart?: boolean }
export interface Candidate {
  start: number; end: number; duration: number; score: number; category: string; reason: string; hook: string;
  transcript: string; language: string; confidence: number; signals: Record<string, number>; fingerprint?: string;
}
export interface SelectInput {
  videoKey: string; duration: number; introEnd: number; outroStart: number;
  energy: number[]; energyStep: number; scenes: number[]; silence: Interval[]; cues: Cue[];
  /** optional: live-chat / replay-heatmap series and gaming signals (see external.ts) */
  external?: Series[]; gaming?: boolean;
  profile?: ResolvedContentProfile; vocabulary?: string[];
  /** category -> multiplier learned from this channel's own retention data (0.9..1.15) */
  categoryPrior?: Record<string, number>;
}

import { externalBoost, gamingScore, type Series } from './external.ts';
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

function sliceEnergy(e: number[], step: number, a: number, b: number): number[] {
  return e.slice(Math.max(0, Math.floor(a / step)), Math.max(0, Math.ceil(b / step)));
}
/** Hook-first start: a clip must not open on dead air. If the first 3 s are quiet and a real audio onset follows within 4 s, start just before the onset (never below minSec). Pure. */
export function hookStart(a: number, b: number, energy: number[], step: number, minSec: number, lo: number): { start: number; moved: boolean } {
  const first = sliceEnergy(energy, step, a, a + 3); if (!first.length || mean(first) >= 0.25) return { start: a, moved: false };
  const i0 = Math.floor(a / step), n = Math.ceil(4 / step);
  for (let i = i0; i < Math.min(energy.length - 1, i0 + n); i++) if ((energy[i] ?? 0) >= 0.45 && (energy[i + 1] ?? 0) >= 0.35) { const ns = Math.max(lo, i * step - 0.4); return b - ns >= minSec && ns > a + 0.5 ? { start: +ns.toFixed(2), moved: true } : { start: a, moved: false }; }
  return { start: a, moved: false };
}
function silenceRatio(sil: Interval[], a: number, b: number): number {
  let s = 0; for (const i of sil) s += Math.max(0, Math.min(b, i.end) - Math.max(a, i.start));
  return s / Math.max(0.001, b - a);
}
export function overlapRatio(a: [number, number], b: [number, number]): number {
  const o = Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
  return o / Math.max(0.001, Math.min(a[1] - a[0], b[1] - b[0]));
}
/** Sports moments: the big-play words commentators shout (EN + Hinglish). 0..1 */
const SPORTS_WORDS = ['goal', 'gol', 'wicket', 'six', 'sixer', 'chhakka', 'chakka', 'four', 'out', 'bowled', 'catch', 'dropped', 'lbw', 'drs', 'review', 'penalty', 'var', 'offside', 'save', 'saved', 'red card', 'century', 'hat-trick', 'hattrick', 'run out', 'what a', 'unbelievable', 'last ball', 'last minute', 'winner'];
/** News: breaking/announcement/claim words. Ads: offer/CTA words (ads are kept short + product-benefit led). 0..1 */
const NEWS_WORDS = ['breaking', 'update', 'announced', 'confirmed', 'report', 'according to', 'government', 'minister', 'police', 'court', 'election', 'war', 'attack', 'just in', 'khabar', 'sarkar', 'live'];
const ADS_WORDS = ['offer', 'discount', 'sale', 'buy now', 'limited', 'free', 'price', 'only', 'order', 'download', 'link in bio', 'shop', 'launch', 'new', 'best', 'guarantee', 'coupon', 'code'];
const wordHits = (text: string, ws: string[]): number => { const t = ` ${text.toLowerCase()} `; let n = 0; for (const w of ws) if (t.includes(' ' + w + ' ') || t.includes(' ' + w + ',') || t.includes(' ' + w + '.')) n++; return Math.min(1, n / 3); };
export const newsScore = (text: string): number => wordHits(text, NEWS_WORDS);
export const adsScore = (text: string): number => wordHits(text, ADS_WORDS);
export function sportsScore(text: string): number { const t = ` ${text.toLowerCase()} `; let n = 0; for (const w of SPORTS_WORDS) if (new RegExp(`[^a-z0-9]${w.replace(/[-\s]/g, '[- ]')}[^a-z0-9]`).test(t)) n++; return Math.min(1, n / 3); }
function customVocabularyScore(text: string, terms: string[]): number {
  if (!text || !terms.length) return 0;
  const lower = text.toLocaleLowerCase();
  const matches = terms.filter((term) => lower.includes(term)).length;
  return matches / Math.min(3, terms.length);
}

/** Snap a boundary to the nearest natural pause (silence) within tol so clips don't cut mid-word. */
function snap(t: number, sil: Interval[], tol: number, lo: number, hi: number): number {
  let best = t; let bd = tol;
  for (const i of sil) {
    const mid = (i.start + i.end) / 2;
    const d = Math.abs(mid - t);
    if (d < bd && mid >= lo && mid <= hi) { bd = d; best = Math.min(hi, Math.max(lo, mid)); }
  }
  return best;
}

/**
 * Slide windows over the USABLE span [introEnd, outroStart] — the whole timeline, not just the start.
 * Score = weighted energy peak/variance, scene dynamism, speech density, text hook/emotion, penalised by silence and filler.
 * Then NMS picks distinct, non-overlapping top windows. Quality floor (minScore) prevents filler clips.
 */
export function selectCandidates(inp: SelectInput, p: SelectParams): Candidate[] { return selectDetailed(inp, p).picked; }
export interface Rejected extends Candidate { why: string }
/** Same selection, plus the best moments that were NOT taken, each with a specific reason (Review gallery / learning). */
export function selectDetailed(inp: SelectInput, p: SelectParams): { picked: Candidate[]; rejected: Rejected[] } {
  const profile = inp.profile ?? 'general';
  const gaming = inp.gaming === true || profile === 'gaming' || profile === 'only_gaming';
  const killfeedSeries = inp.external?.filter((x) => x.name === 'killfeed') ?? [];
  const vocabulary = profile === 'custom' ? [...new Set((inp.vocabulary ?? []).map((x) => x.trim().toLocaleLowerCase()).filter(Boolean))] : [];
  const lo = inp.introEnd; const hi = inp.outroStart;
  if (hi - lo < p.minSec) return { picked: [], rejected: [] };
  const hasText = inp.cues.length > 0; const sents = hasText ? sentencesFromCues(inp.cues) : [];
  const stride = Math.max(2, p.targetSec / 6);
  const lens = [...new Set([p.minSec, (p.minSec + p.targetSec) / 2, p.targetSec, (p.targetSec + p.maxSec) / 2, p.maxSec].map((x) => Math.round(x)))].filter((x) => x >= p.minSec && x <= p.maxSec);
  const all: Candidate[] = [];

  for (let s = lo; s + p.minSec <= hi + 1e-6; s += stride) {
    for (const len of lens) {
      let a = s; let b = Math.min(hi, s + len);
      if (b - a < p.minSec) continue;
      a = snap(a, inp.silence, 1.2, lo, b - p.minSec);
      b = snap(b, inp.silence, 1.2, a + p.minSec, hi);
      if (hasText) [a, b] = snapToSentences(a, b, sents, { lo, hi, minLen: p.minSec, maxLen: p.maxSec });
      if (p.hookStart !== false) a = hookStart(a, b, inp.energy, inp.energyStep, p.minSec, lo).start;
      const dur = b - a;
      if (dur < p.minSec || dur > p.maxSec + 0.01) continue;
      const en = sliceEnergy(inp.energy, inp.energyStep, a, b);
      const energyMean = mean(en);
      const peak = en.length ? Math.max(...en) : 0;
      const variance = en.length ? Math.sqrt(mean(en.map((x) => (x - energyMean) ** 2))) : 0;
      const cuts = inp.scenes.filter((t) => t >= a && t <= b).length;
      const pace = clamp01(cuts / Math.max(1, dur / 6));
      const sil = silenceRatio(inp.silence, a, b);
      const txt = hasText ? textInRange(inp.cues, a, b) : '';
      const words = txt ? txt.split(/\s+/).length : 0;
      const speech = hasText ? clamp01(words / (dur * 2.2)) : clamp01(1 - sil);
      const ts = scoreText(txt); const inS = hasText ? sentencesIn(sents, a, b) : []; const hk = inS.length ? hookScore(inS[0]!.text) : 0; const pay = inS.length ? payoffScore(inS[inS.length - 1]!.text) : 0;
      // Narrative completeness: starts right after a pause and ends on one (clean cut points).
      const cleanStart = inp.silence.some((i) => Math.abs((i.start + i.end) / 2 - a) < 1.3 || Math.abs(i.end - a) < 0.6) ? 1 : 0;
      const cleanEnd = inp.silence.some((i) => Math.abs((i.start + i.end) / 2 - b) < 1.3 || Math.abs(i.start - b) < 0.6) ? 1 : 0;
      const complete = (cleanStart + cleanEnd) / 2;
      const lenFit = 1 - Math.min(1, Math.abs(dur - p.targetSec) / p.targetSec) * 0.5;

      let score = 0.28 * clamp01(peak * 0.6 + energyMean * 0.4) + 0.12 * clamp01(variance * 2.5) + 0.12 * pace + 0.16 * speech
        + 0.16 * complete + 0.06 * lenFit + (hasText ? 0.1 * Math.max(ts.hook, ts.emotion ? 0.7 : 0) + 0.08 * hk + 0.04 * pay : 0.0);
      const ext = inp.external?.length ? externalBoost(inp.external, a, b) : 0; const gm = gaming && hasText ? gamingScore(txt) : 0;
      const killfeed = killfeedSeries.length ? externalBoost(killfeedSeries, a, b) : 0;
      if (profile === 'only_gaming' && !hasStrongGamingEvidence(txt) && killfeed < 0.35) continue;
      const custom = profile === 'custom' && hasText ? customVocabularyScore(txt, vocabulary) : 0;
      score += 0.22 * ext + 0.12 * gm; // audience reaction (chat/replays) is the strongest free signal; gaming callouts add on top
      let profileSignal = 0;
      if (profile === 'vlog') profileSignal = 0.06 * complete + 0.05 * hk + 0.05 * pay;
      else if (profile === 'podcast') profileSignal = 0.1 * speech + 0.04 * hk + 0.03 * complete;
      else if (profile === 'comedy' || profile === 'reaction') profileSignal = 0.1 * (ts.emotion ? 0.75 : 0) + 0.08 * ext + 0.04 * peak;
      else if (profile === 'educational') profileSignal = 0.08 * speech + 0.07 * hk + 0.05 * pay;
      else if (profile === 'news') profileSignal = 0.12 * newsScore(txt) + 0.06 * hk + 0.06 * complete + 0.04 * ext;
      else if (profile === 'ads') profileSignal = 0.12 * adsScore(txt) + 0.08 * hk + 0.06 * complete;
      else if (profile === 'sports') profileSignal = 0.12 * sportsScore(txt) + 0.08 * peak + 0.06 * ext + 0.04 * complete; // goal/wicket/six + crowd roar + a finished play
      else if (profile === 'custom') profileSignal = 0.12 * custom;
      score += profileSignal;
      score *= 1 - 0.8 * clamp01(sil - 0.25) - 0.6 * ts.filler;
      score = clamp01(score);

      const category = gm >= 0.66 ? 'gaming_moment' : ext >= 0.7 ? 'crowd_reaction' : ts.emotion ?? (peak > 0.85 && variance > 0.2 ? 'high_energy' : pace > 0.6 ? 'dynamic_visuals' : speech > 0.6 ? 'dialogue' : 'general');
      const prior = inp.categoryPrior?.[category]; if (prior) score = clamp01(score * prior);
      const reasons = [
        peak > 0.8 ? 'audio energy peak' : '', variance > 0.2 ? 'dynamic audio' : '', pace > 0.5 ? 'frequent scene changes' : '',
        complete >= 1 ? 'clean start/end on natural pauses' : '', ts.hook > 0 ? 'hook words in speech' : '', hk >= 0.5 ? 'strong opening line' : '', pay >= 0.9 ? 'ends on a finished thought' : '', ext >= 0.5 ? 'chat/replay spike' : '', gm > 0 ? 'gaming callouts in speech' : '', ts.emotion ? `emotion cue: ${ts.emotion}` : '',
      ].filter(Boolean);
      all.push({
        start: +a.toFixed(2), end: +b.toFixed(2), duration: +dur.toFixed(2), score: +score.toFixed(4), category,
        reason: reasons.join('; ') || 'steady content', hook: (inS[0]?.text ?? txt.split(/(?<=[.!?।])\s+/)[0] ?? '').slice(0, 140),
        transcript: txt, language: guessLanguage(txt), confidence: +(hasText ? 0.7 : 0.5).toFixed(2),
        signals: { peak: +peak.toFixed(3), energy: +energyMean.toFixed(3), variance: +variance.toFixed(3), pace: +pace.toFixed(3), silence: +sil.toFixed(3), external: +ext.toFixed(3), gaming: +gm.toFixed(3), speech: +speech.toFixed(3), complete, hookLine: +hk.toFixed(2), payoff: +pay.toFixed(2), profile: +profileSignal.toFixed(3) },
      });
    }
  }

  all.sort((x, y) => y.score - x.score);
  const picked: Candidate[] = []; const rejected: Rejected[] = []; const why = (c: Candidate): string => {
    const g = c.signals; if (c.score < p.minScore) { const r = [(g.hookLine ?? 0) < 0.3 && g.speech! > 0.3 ? 'Low Hook' : '', (g.complete ?? 1) < 1 ? 'Mid-sentence cut / no natural pause at the edges' : '', (g.silence ?? 0) > 0.35 ? 'Too much silence' : '', (g.peak ?? 0) < 0.4 ? 'Flat audio energy' : ''].filter(Boolean); return `Low score ${(c.score * 100).toFixed(0)} < ${(p.minScore * 100).toFixed(0)}${r.length ? ': ' + r.join(', ') : ''}`; }
    return 'Overlaps a better clip';
  };
  for (const c of all) {
    if (p.maxClips > 0 && picked.length >= p.maxClips) { if (rejected.length < 12) rejected.push({ ...c, why: 'Beyond the max clips per video' }); continue; }
    const free = picked.every((q) => overlapRatio([c.start, c.end], [q.start, q.end]) <= p.maxOverlap);
    if (c.score >= p.minScore && free) { c.fingerprint = shortHash(`${inp.videoKey}:${Math.round(c.start)}:${Math.round(c.end)}`, 16); picked.push(c); continue; }
    if (rejected.length < 40 && rejected.every((q) => overlapRatio([c.start, c.end], [q.start, q.end]) <= 0.3)) { c.fingerprint = shortHash(`${inp.videoKey}:${Math.round(c.start)}:${Math.round(c.end)}`, 16); rejected.push({ ...c, why: free ? why(c) : 'Overlaps a better clip' }); }
  }
  return { picked: picked.sort((x, y) => x.start - y.start), rejected: rejected.slice(0, 12) };
}
