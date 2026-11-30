import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/db.ts';
import { logRightsDecision, getRightsDecisions, type RightsDecision } from '../src/edit/rightscheck.ts';

test('rights decision is really stored and read back (store.exec varargs, not a swallowed error)', () => {
  const store = new Store(':memory:');
  const d: RightsDecision = { decision: 'FLAG', reason: 'watermark @abc', watermark: { detected: true, confidence: 0.8, text: '@abc', frames: [] } as never, commentary: { hasCommentary: false, confidence: 0.1, speechSegments: 0 } as never, checkedAt: Date.now() };
  logRightsDecision(store, '7', d);
  const r = getRightsDecisions(store, '7'); assert.equal(r.length, 1); assert.equal(r[0]!.decision, 'FLAG'); assert.equal(r[0]!.watermark.text, '@abc');
});
