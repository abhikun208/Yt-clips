import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withChannelMention, nativeMeta } from '../src/seo/platformmeta.ts';

test('own-channel mention is appended once, per platform, skipped when empty/unknown', () => {
  const d = withChannelMention('instagram_reels', 'hello', 'Decider Gaming');
  assert.match(d, /Follow Decider Gaming for more$/);
  assert.equal(withChannelMention('instagram_reels', d, 'Decider Gaming'), d);
  assert.equal(withChannelMention('instagram_reels', 'x', '  '), 'x');
  assert.equal(withChannelMention('pinterest', 'x', 'A'), 'x');
  assert.match(withChannelMention('youtube_shorts', 'x', 'Yashh Comedy'), /Yashh Comedy ko follow/);
});
test('youtube description keeps timestamp line and gets the channel line after it', () => {
  const n = nativeMeta('youtube_shorts', { title: 'Funny moment', description: 'Body text here', transcript: 'Yeh pehla vaakya hai bhai.' });
  const d = withChannelMention('youtube_shorts', n.description, 'Yashh Comedy');
  assert.match(d, /⏱ 0:00/); assert.ok(d.indexOf('⏱') < d.indexOf('Yashh Comedy'));
});
