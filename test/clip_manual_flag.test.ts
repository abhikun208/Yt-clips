import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('clip rows carry a manual flag and the UI has a Manual tab + account-add dialog', () => {
  const app = readFileSync(new URL('../src/server/app.ts', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
  assert.match(app, /s\.kind='local'/);
  assert.match(ui, /\['manual','✋ Manual videos'\]/); // own filter view in Clips (the dashboard keeps exactly 6 tabs)
  assert.match(ui, /function addAcctDialog/);
  assert.doesNotMatch(ui, /\(label: '\+esc\(c\.name\)/); // the confusing "(label: Main)" text is gone
});
