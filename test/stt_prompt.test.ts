import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveSttPrompt, sttLang } from '../src/analysis/stt.ts';

const cfg = (o: Record<string, unknown> = {}) => ({ stt: { ...o } }) as never;

test('default prompt carries Hinglish gaming vocabulary and language is forced hi', () => {
  const p = effectiveSttPrompt(cfg());
  for (const w of ['Free Fire', 'bundle', 'elite pass', 'OP', 'clutch', 'headshot', 'bhai']) assert.ok(p.toLowerCase().includes(w.toLowerCase()), w);
  assert.equal(sttLang(cfg()), 'hi');
});
test('UI custom dictionary is appended once, even over a caller prompt', () => {
  const p = effectiveSttPrompt(cfg({ dictionary: ['Ajju', 'clutch'] }), 'Gameplay commentary.');
  assert.ok(p.includes('Ajju')); assert.equal(p.split('Ajju').length, 2);
  assert.ok(p.startsWith('Gameplay commentary.'));
});
