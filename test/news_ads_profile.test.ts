import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectContent } from '../src/analysis/contentdetect.ts';
import { newsScore, adsScore } from '../src/analysis/select.ts';
import { isContentProfile } from '../src/content-profile.ts';
import { recipeFor } from '../src/styles/recipes.ts';

test('news and ads are real profiles with detection, scoring and a recipe', () => {
  assert.ok(isContentProfile('news') && isContentProfile('ads'));
  assert.equal(detectContent('breaking news: the minister announced, according to police and court reports, election khabar').profile, 'news');
  assert.equal(detectContent('buy now limited offer use code SAVE discount order now link in bio shop now').profile, 'ads');
  assert.ok(newsScore('breaking update confirmed by the government') >= 0.99 && newsScore('chai peete hain') === 0);
  assert.ok(adsScore('big sale discount offer, order now') >= 0.99 && adsScore('aaj mausam achha hai') === 0);
  for (const p of ['news', 'ads']) assert.ok(recipeFor(p as never)?.reason, p);
});
