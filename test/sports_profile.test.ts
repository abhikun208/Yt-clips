import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectContent } from '../src/analysis/contentdetect.ts';
import { sportsScore } from '../src/analysis/select.ts';
import { isContentProfile } from '../src/content-profile.ts';

test('sports is a real profile: cricket / football talk is detected, big-play words score, dead talk does not', () => {
  assert.ok(isContentProfile('sports'));
  const c = detectContent('ye wicket dekho bowler ne lbw ke liye drs liya, batsman out, last over mein sixer aur century');
  assert.equal(c.profile, 'sports'); assert.equal(c.subType, 'cricket');
  assert.equal(detectContent('penalty var referee offside striker goal free kick').subType, 'football');
  assert.ok(sportsScore('what a goal unbelievable penalty saved') >= 0.99);
  assert.equal(sportsScore('aaj mausam achha hai chai peete hain'), 0);
});
