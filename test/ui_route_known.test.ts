import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('routing matrix: "purana route" check compares route platform (youtube_shorts) with the account platform MAPPED the same way (was: youtube vs youtube_shorts => every healthy route showed as orphan)', () => {
  const h = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
  assert.ok(h.includes("const known=new Set(acc.map(a=>PL[a.platform]+'|'+a.id));"));
  assert.ok(!h.includes("const known=new Set(acc.map(a=>a.platform+'|'+a.id));"));
});
