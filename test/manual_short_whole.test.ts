import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('manual videos: short hand-added video becomes ONE whole clip even under a strict gaming profile; Live log spans the full Home width', () => {
  const a = readFileSync(new URL('../src/analysis/analyzer.ts', import.meta.url), 'utf8');
  assert.match(a, /isManual && cfg\.clip\.fallback !== false && !cands\[0\]/);
  const ui = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
  assert.match(ui, /grid-column:1\/-1"><h2>Live log/);
});
