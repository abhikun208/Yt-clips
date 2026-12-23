import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localMetadata } from '../src/seo/local.ts';
import { nativeMeta } from '../src/seo/platformmeta.ts';
import { fitTags, calmCaps } from '../src/seo/llm.ts';

const transcript = 'Last zone me 1v4 clutch tha. Ye galti ho gayi yaar, lekin phir ek headshot se sab palat gaya! Insane comeback dekho, chat pagal ho gaya.';
const PLATFORMS = ['youtube_shorts', 'instagram_reels', 'facebook_reels', 'tiktok', 'pinterest'];

test('local fallback (AI 429/503) still gives a full pack: title, multi-line description, tags<=500, thumbnail text', () => {
  const m = localMetadata({ transcript, category: 'gaming', language: 'hinglish', hook: 'Last zone me 1v4 clutch', channelName: 'Test', hashtags: ['#gaming', '#freefire'] });
  assert.ok(m.title.length >= 8 && m.title.length <= 100, m.title);
  assert.ok(m.description.split('\n').length >= 3 && m.description.length > 60);
  assert.ok(m.tags.length >= 4 && m.tags.join(',').length <= 500);
  assert.ok(m.thumbnailText.length >= 2 && m.thumbnailText.length <= 40);
  assert.ok(m.titles.length >= 1);
});
test('every platform gets title+description+hashtags, no undefined/null, no ALL-CAPS shout title', () => {
  const m = localMetadata({ transcript, category: 'gaming', language: 'hinglish', hashtags: ['#gaming'] });
  for (const p of PLATFORMS) {
    const n = nativeMeta(p, { title: calmCaps('INSANE 1V4 CLUTCH MOMENT'), description: m.description, hashtags: ['#gaming', '#clutch', '#freefire'], keywords: m.keyphrases, language: 'hinglish', transcript, thumbnailText: m.thumbnailText });
    assert.ok(n.title.length > 3 && n.description.length > 10 && n.hashtags.length >= 1, p);
    assert.ok(!/undefined|null/.test(n.title + n.description), p);
    assert.ok(n.title !== n.title.toUpperCase(), p + ' title shouting: ' + n.title);
  }
});
test('tags budget and caps calming are enforced', () => {
  const many = Array.from({ length: 80 }, (_, i) => 'keyword number ' + i);
  assert.ok(fitTags(many).join(',').length <= 500);
  assert.notEqual(calmCaps('THIS IS A SHOUTING TITLE'), 'THIS IS A SHOUTING TITLE');
});
