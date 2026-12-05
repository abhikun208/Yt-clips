import type { Config } from '../config.ts';

/** Decide whether the on-screen title strip must be skipped (plain captions only). Skip when the transcript is unreliable (mean cue confidence < 0.6) or the title has 3+ tokens that are not real words. */
const VOWEL = /[aeiouऀ-ॿ]/i;
/** Heuristic (no dictionary ships with the app): a token is "non-word" when it cannot be pronounced - no vowel, 4+ consonants in a row, a letter repeated 3+ times, or digits glued to letters. Owner's custom dictionary words are always fine. */
export function nonWordTokens(title: string, dictionary: string[] = []): string[] {
  const ok = new Set(dictionary.map((w) => w.toLowerCase()));
  return (title.match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length > 1 && !/^\d+$/.test(t) && !ok.has(t.toLowerCase()) && (!VOWEL.test(t) || /[^aeiou\d\W]{4,}/i.test(t) || /(.)\1{2,}/i.test(t) || (/\d/.test(t) && /\p{L}/u.test(t))));
}
export function transcriptConfidence(cues: { conf?: { logprob?: number } }[]): number | null {
  const p = cues.map((c) => c.conf?.logprob).filter((x): x is number => typeof x === 'number' && Number.isFinite(x)).map((x) => Math.exp(Math.min(0, x)));
  return p.length ? p.reduce((a, b) => a + b, 0) / p.length : null;
}
export function titleStripSkip(title: string | null | undefined, cues: { conf?: { logprob?: number } }[], cfg: Config): string | null {
  if (!title) return null;
  const conf = transcriptConfidence(cues); if (conf !== null && conf < 0.6) return `transcript confidence ${conf.toFixed(2)} < 0.6`;
  const bad = nonWordTokens(title, cfg.stt.dictionary ?? []); if (bad.length >= 3) return `title has ${bad.length} non-word tokens (${bad.slice(0, 4).join(', ')})`;
  return null;
}
