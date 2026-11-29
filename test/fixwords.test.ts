import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptFixed } from '../src/analysis/fixwords.ts';

test('caption word fixer: accepts same-count small fixes, rejects count change / rewrites / empty', () => {
  assert.deepEqual(acceptFixed(['ye hav hai', 'phather aaya'], ['ye heavy hai', 'father aaya']), ['ye heavy hai', 'father aaya']);
  assert.equal(acceptFixed(['a b', 'c d'], ['a b']), null);
  assert.equal(acceptFixed(['hello there friend'], ['x']), null);
  assert.equal(acceptFixed(['abc'], ['']), null);
  assert.equal(acceptFixed(['abc'], 'nope'), null);
});
