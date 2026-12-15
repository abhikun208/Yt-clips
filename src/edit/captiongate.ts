import type { Cue } from '../analysis/transcript.ts';
import { isJunkCue } from '../analysis/sanity.ts';

/** Share of cues the STT engine itself doubts: junk (loops, symbols, low logprob / high no_speech) or the same word 3+ times in a row ("gop gop gop"). Pure. */
const RUN = /\b([\p{L}\p{N}']{2,})(?:\s+\1\b){2,}/iu;
export function doubtfulShare(cues: Cue[]): { share: number; bad: number } {
  if (!cues.length) return { share: 0, bad: 0 };
  const bad = cues.filter((c) => isJunkCue(c) || RUN.test(c.text) || (c.conf !== undefined && (c.conf.logprob < -0.9 || c.conf.no_speech > 0.6))).length;
  return { share: bad / cues.length, bad };
}
