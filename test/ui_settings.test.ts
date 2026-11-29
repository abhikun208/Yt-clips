import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../src/server/ui.html', import.meta.url), 'utf8');
test('settings UI: key fields are password inputs, saved keys show only dots, error text is masked before display', () => {
  const m = /const maskKeys=(t=>[^\n]*?);\n/.exec(html); assert.ok(m, 'maskKeys helper exists');
  const mask = (0, eval)(`(${m![1]})`) as (t: string) => string;
  assert.equal(mask('bad key gsk_abcdefghijk123456 rejected'), 'bad key gsk_•••• rejected');
  assert.equal(mask('AIzaSyABCDEFGHIJKLMN failed'), 'AIza•••• failed');
  assert.ok(/type="password" class="grow" style="min-width:12em" data-pk=/.test(html), 'provider key input is type=password');
  assert.ok(!/data-pk="'\+p\.id\+'" value=/.test(html), 'a key is never written back into an input value');
  assert.match(html, /saved — badalni ho to nayi key paste karo/);
});
