import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pretty, prettyOn } from '../src/util/log.ts';
test('console log is readable on a terminal, JSON elsewhere; secrets stay redacted upstream', () => {
  assert.equal(prettyOn({}, true), true); assert.equal(prettyOn({}, false), false); assert.equal(prettyOn({ LOG_FORMAT: 'json' }, true), false); assert.equal(prettyOn({ LOG_FORMAT: 'pretty' }, false), true);
  const l = pretty({ t: new Date(2026, 11, 24, 13, 42, 44).toISOString(), level: 'warn', msg: 'Channel busy', ctx: { source: 162, why: 'x'.repeat(300) } });
  assert.match(l, /^13:42:44 WARN  Channel busy  source=162 why=x+…$/); assert.ok(l.length < 200);
});
