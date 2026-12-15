import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doubtfulShare } from '../src/edit/captiongate.ts';
const c = (text: string, conf?: { logprob: number; no_speech: number }) => ({ start: 0, end: 1, text, ...(conf ? { conf } : {}) });
test('doubtful captions: loops / low-confidence cues flagged, clean speech not', () => {
  assert.ok(doubtfulShare([c('gop gop gop'), c('pement'), c('tarban', { logprob: -1.4, no_speech: 0.1 })]).share >= 0.5);
  assert.equal(doubtfulShare([c('aaj bahut maza aaya', { logprob: -0.3, no_speech: 0.01 }), c('chalo dekhte hain')]).share, 0);
  assert.equal(doubtfulShare([]).share, 0);
});
