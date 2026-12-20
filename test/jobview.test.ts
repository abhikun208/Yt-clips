import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobView, classifyError, countViews, JOB_VIEWS } from '../src/queue/jobview.ts';

const row = (o: Partial<{ kind: string; state: string; attempts: number; run_after: number; last_error: string | null }> = {}) => ({ id: 1, kind: 'render', key: 'render:1', state: 'PENDING', attempts: 0, run_after: 0, last_error: null, ...o });
const NOW = 1_000_000;

test('all 7 owner states derive from the internal DB states', () => {
  assert.equal(jobView(row(), NOW).view, 'PENDING');
  assert.equal(jobView(row({ state: 'RUNNING' }), NOW).view, 'PROCESSING');
  assert.equal(jobView(row({ state: 'DONE' }), NOW).view, 'COMPLETED');
  assert.equal(jobView(row({ state: 'DEAD', last_error: 'boom' }), NOW).view, 'FAILED');
  assert.equal(jobView(row({ state: 'CANCELLED' }), NOW).view, 'CANCELLED');
  assert.equal(jobView(row({ state: 'RETRY', run_after: NOW + 5000, attempts: 2, last_error: 'ETIMEDOUT' }), NOW).view, 'RETRY_WAIT');
  assert.equal(jobView(row(), NOW, true).view, 'BLOCKED'); // breaker open: heavy job waits
  assert.equal(jobView(row({ kind: 'meta' }), NOW, true).view, 'PENDING'); // light metadata job still runs
  assert.deepEqual(new Set(['PENDING', 'PROCESSING', 'BLOCKED', 'RETRY_WAIT', 'FAILED', 'COMPLETED', 'CANCELLED']), new Set(JOB_VIEWS));
});

test('retry job shows its next retry time; other states do not', () => {
  assert.equal(jobView(row({ state: 'RETRY', run_after: NOW + 9000 }), NOW).nextRetryAt, NOW + 9000);
  assert.equal(jobView(row({ state: 'DEAD' }), NOW).nextRetryAt, null);
  assert.equal(jobView(row({ state: 'RETRY', run_after: NOW - 1 }), NOW).view, 'PENDING'); // due now
});

test('error classes keep quota, auth, timeout and a vanished live chunk apart', () => {
  assert.equal(classifyError('live chunk missing: /x/y.mp4'), 'chunk_gone');
  assert.equal(classifyError('RESOURCE_EXHAUSTED: You exceeded your current quota'), 'quota');
  assert.equal(classifyError('HTTP 429 Too Many Requests'), 'rate_limit');
  assert.equal(classifyError('invalid_grant: Token has been expired or revoked'), 'auth');
  assert.equal(classifyError('request timed out after 60000ms'), 'timeout');
  assert.equal(classifyError('fetch failed ECONNRESET'), 'network');
  assert.equal(classifyError('Unexpected token < in JSON'), 'invalid_response');
  assert.equal(classifyError('ENOENT: no such file or directory'), 'missing_file');
  assert.equal(classifyError('something odd'), 'unknown');
  assert.equal(classifyError(null), null);
});

test('counts add up to the number of jobs', () => {
  const rows = [row(), row({ state: 'DONE' }), row({ state: 'DEAD', last_error: 'x' }), row({ state: 'RUNNING' })].map((r) => jobView(r, NOW));
  const c = countViews(rows); assert.equal(Object.values(c).reduce((a, b) => a + b, 0), 4); assert.equal(c.COMPLETED, 1); assert.equal(c.FAILED, 1);
});
