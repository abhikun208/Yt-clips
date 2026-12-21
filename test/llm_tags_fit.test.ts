import { test } from 'node:test';
import assert from 'node:assert/strict';
import { llmMetadata } from '../src/seo/llm.ts';
import { buildMetadata } from '../src/seo/metadata.ts';

const env = { baseUrl: 'http://x', apiKey: '', model: 'm' };
const base = buildMetadata({ transcript: 'Free fire me clutch kiya bhai ne aur sab hairan reh gaye, last zone me 1v4 jeet gaye dekho kya hua', category: 'general', language: 'hinglish' });
const reply = (o: unknown) => (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(o) } }] }))) as typeof fetch;

test('phone log: 30 long AI tags (>500 chars) are trimmed, not the whole AI answer thrown away', async () => {
  const tags = Array.from({ length: 30 }, (_, i) => `free fire clutch moment number ${i} bhai`);
  assert.ok(tags.join(',').length > 500);
  const r = await llmMetadata(base, 'free fire clutch', env, reply({ title: 'Last Zone Mein 1v4 Clutch Ye Kya Hua', about: 'Is clip mein bhai ne 1v4 clutch kiya.', highlights: ['clutch'], tags, hashtags: [] }));
  assert.equal(r.source, 'llm');
  assert.ok(r.tags.join(',').length <= 480);
  assert.ok(r.tags.length >= 8);
  assert.ok(!r.warnings.some((w) => /template used/.test(w)));
});

test('ALL CAPS AI title is normalised (only 1-3 words stay in caps)', async () => {
  const r = await llmMetadata(base, 'free fire clutch', env, reply({ title: 'YE BUNDLE DEKH KAR FREE FIRE PLAYERS RO PADENGE', about: 'a b c', tags: ['free fire'] }));
  assert.equal(r.source, 'llm');
  const t = r.title.replace(/#Shorts/i, '').replace(/[^A-Za-z]/g, '');
  assert.notEqual(t, t.toUpperCase());
});
