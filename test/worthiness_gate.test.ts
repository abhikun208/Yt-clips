import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gateCandidates } from '../src/analysis/qualitygate.ts';
import type { Candidate } from '../src/analysis/select.ts';

const mk = (start: number, sig: Record<string, number>, o: Partial<Candidate> = {}): Candidate => ({ start, end: start + 30, duration: 30, score: 0.5, category: 'general', reason: '', hook: '', transcript: `kuch alag baat hai yahan par bhai number ${start} dekho kya hua tha aaj poora kissa sunao`, language: 'hi', confidence: 0.9, signals: { peak: 0.7, energy: 0.5, variance: 0.3, silence: 0.1, speech: 0.8, hookLine: 0.6, payoff: 0.6, external: 0, gaming: 0, complete: 1, ...sig }, fingerprint: `f${start}`, ...o }) as Candidate;

test('worthiness: flat / silent / unclear moments are dropped before render, a strong moment survives', () => {
  const good = mk(0, {});
  const flat = mk(100, { peak: 0.2, variance: 0.05, hookLine: 0, payoff: 0.1 });
  const silent = mk(200, { silence: 0.6, hookLine: 0.2 });
  const garbled = mk(300, { speech: 0.9 }, { confidence: 0.2, score: 0.4 });
  const r = gateCandidates([good, flat, silent, garbled], { minScore: 0.35 });
  assert.deepEqual(r.keep.map((c) => c.start), [0]);
  assert.deepEqual(r.dropped.map((d) => d.reason).sort(), ['flat', 'too_silent', 'unclear']);
  const gaming = mk(400, { peak: 0.2, variance: 0.05, hookLine: 0, payoff: 0.1, gaming: 0.8 }); // a quiet but real gameplay highlight is NOT flat
  assert.equal(gateCandidates([gaming], { minScore: 0.35 }).keep.length, 1);
});
