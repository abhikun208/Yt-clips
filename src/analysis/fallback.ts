import { selectDetailed, type Candidate, type SelectInput, type SelectParams } from './select.ts';
import { shortHash } from '../util/hash.ts';
import { overlapRatio } from './select.ts';
import { textInRange, guessLanguage } from './transcript.ts';

/**
 * "Legacy Mode": when the AI layers find no clip good enough, the queue must NOT go empty. Backup clips are made from
 *   1) the strongest audio/visual windows (same scorer, threshold removed)  -> category 'fallback_energy'
 *   2) plain timestamp splitting (no audio energy at all)                    -> category 'fallback_time'
 * Every backup clip is tagged: category `fallback_*`, reason "Fallback Generated: ...", signals.fallback = 1 (so it can be told apart / used for training).
 * Never overlaps an existing clip. Pure function.
 */
export const isFallback = (category: string | null | undefined): boolean => !!category && category.startsWith('fallback_');
export function fallbackCandidates(inp: SelectInput, p: SelectParams, existing: { start: number; end: number }[], max: number): Candidate[] {
  if (max <= 0) return [];
  const out: Candidate[] = []; const free = (a: number, b: number) => [...existing, ...out].every((q) => overlapRatio([a, b], [q.start, q.end]) <= Math.min(0.2, p.maxOverlap));
  const hasEnergy = inp.energy.length > 4 && Math.max(...inp.energy) > 0.12;
  if (hasEnergy) {
    const d = selectDetailed(inp, { ...p, minScore: 0, maxClips: 0, maxOverlap: 0.2 });
    for (const c of d.picked.sort((x, y) => y.score - x.score)) { if (out.length >= max) break; if (!free(c.start, c.end)) continue; out.push({ ...c, category: 'fallback_energy', reason: `Fallback Generated: strongest audio/visual window (no clip reached the quality bar)`, signals: { ...c.signals, fallback: 1 } }); }
  }
  if (out.length < max) { // timestamp split of the usable range
    const len = Math.min(p.maxSec, Math.max(p.minSec, p.targetSec)); const lo = inp.introEnd, hi = inp.outroStart;
    for (let a = lo; a + p.minSec <= hi + 1e-6 && out.length < max; a += len) {
      const b = Math.min(hi, a + len); if (b - a < p.minSec || !free(a, b)) continue; const txt = inp.cues.length ? textInRange(inp.cues, a, b) : '';
      out.push({ start: +a.toFixed(2), end: +b.toFixed(2), duration: +(b - a).toFixed(2), score: 0.2, category: 'fallback_time', reason: 'Fallback Generated: timestamp split (no usable audio/visual signal)', hook: txt.slice(0, 140), transcript: txt, language: txt ? guessLanguage(txt) : 'hi', confidence: 0.3, signals: { fallback: 1 } });
    }
  }
  for (const c of out) c.fingerprint = shortHash(`${inp.videoKey}:fb:${Math.round(c.start)}:${Math.round(c.end)}`, 16);
  return out.sort((x, y) => x.start - y.start);
}
