import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBestTitle, scoreMetadata } from '../src/seo/score.ts';
import type { Metadata } from '../src/seo/metadata.ts';

const md = (titles: string[]): Metadata => ({ titles, title: titles[0] + ' #Shorts', description: 'x'.repeat(300), tags: ['a', 'b', 'c', 'd', 'e'], hashtags: ['#a', '#b', '#c'], keywords: ['clutch'], language: 'hinglish', thumbnailText: 'CLUTCH', source: 'llm', warnings: [], generic: false } as unknown as Metadata);

test('pickBestTitle: of 3 variants the highest checklist-CTR one leads; ties keep the first', () => {
  const weak = 'video'; const strong = 'Ye clutch kaise hua? 1v4 insane 🔥';  const mid = 'Aaj ka match dekho bhai ekdum alag';
  const m = pickBestTitle(md([weak, mid, strong]), { keyphrases: ['clutch'] });
  assert.equal(m.titles[0], strong); assert.equal(m.title, strong + ' #Shorts'); assert.equal(m.titles.length, 3);
  const best = scoreMetadata({ ...m }, { keyphrases: ['clutch'] }).ctr; for (const t of [weak, mid]) assert.ok(best >= scoreMetadata({ ...m, title: t + ' #Shorts' }, { keyphrases: ['clutch'] }).ctr);
  const tie = pickBestTitle(md(['Same style title here ok', 'Same style title here ok']), {}); assert.equal(tie.titles[0], 'Same style title here ok');
  const one = md(['only one']); assert.equal(pickBestTitle(one), one);
});
