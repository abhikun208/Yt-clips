import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEntries, isLiveStatus } from '../src/sources/youtube.ts';

test('live / ex-live streams are recognised so their VOD is never downloaded', () => {
  const e = parseEntries(JSON.stringify({ entries: [{ id: 'abcdefghijk', title: 'a', duration: 10, live_status: 'was_live' }, { id: 'bcdefghijkl', title: 'b', duration: 5, live_status: 'not_live' }, { id: 'cdefghijklm', title: 'c' }] }));
  assert.deepEqual(e.map((x) => isLiveStatus(x.liveStatus)), [true, false, false]);
  for (const s of ['is_live', 'was_live', 'post_live', 'is_upcoming']) assert.equal(isLiveStatus(s), true);
  assert.equal(isLiveStatus('not_live'), false); assert.equal(isLiveStatus(undefined), false);
});
