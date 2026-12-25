import { test } from 'node:test';
import assert from 'node:assert/strict';
import { momentTypes, momentTypeLabel } from '../src/analysis/momenttype.ts';
test('owner checklist moment types are recognised from English + Hinglish commentary; boring talk gets none', () => {
  assert.match(momentTypeLabel('last zone me 1v4 clutch tha, headshot laga diya'), /1vX clutch/);
  assert.deepEqual(momentTypes('wicket! chhakka! last over thriller').map((m) => m.id), ['cricket']);
  assert.ok(momentTypes('booyah chicken dinner bhai').some((m) => m.id === 'victory'));
  assert.ok(momentTypes('ye secret kisi ko nahi pata, pehli baar bata raha hu').some((m) => m.id === 'revelation'));
  assert.equal(momentTypes('aaj hum chalte hain aur kuch nahi hua').length, 0);
});
