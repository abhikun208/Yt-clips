import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleStripSkip, nonWordTokens, transcriptConfidence } from '../src/edit/titleguard.ts';
const cfg = (dictionary: string[] = []) => ({ stt: { dictionary } }) as never;
const cue = (lp: number) => ({ conf: { logprob: lp } });
test('title strip skipped on low transcript confidence (<0.6) or 3+ non-word tokens; kept otherwise', () => {
  assert.equal(titleStripSkip('1v4 Clutch Kar Diya Free Fire', [cue(-0.1), cue(-0.2)], cfg()), null);
  assert.match(titleStripSkip('Clutch Kar Diya', [cue(-1.5), cue(-2)], cfg())!, /confidence 0\.\d+ < 0\.6/);
  assert.equal(titleStripSkip('Clutch Kar Diya', [], cfg()), null, 'no confidence data => not skipped on that rule');
  assert.match(titleStripSkip('Xqzrt Bzzzk Pfftw Kya', [cue(-0.1)], cfg())!, /3 non-word tokens/);
  assert.equal(titleStripSkip('Xqzrt Bzzzk Kya Hua', [cue(-0.1)], cfg()), null, 'only 2 non-words => keep');
  assert.deepEqual(nonWordTokens('Xqzrt Bzzzk Pfftw', ['xqzrt', 'bzzzk', 'pfftw']), [], 'owner dictionary words are fine');
  assert.ok(Math.abs(transcriptConfidence([cue(0)])! - 1) < 1e-9);
});
