import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { autoUpdate } from '../src/ops/autoupdate.ts';
import { tmpDir } from './helpers.ts';

const sh = (cwd: string, ...a: string[]) => { const r = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const world = () => {
  const d = tmpDir(); const origin = join(d, 'origin.git'); mkdirSync(origin); sh(origin, 'init', '--bare', '-b', 'main');
  const a = join(d, 'install'); sh(d, 'clone', '-q', origin, a); writeFileSync(join(a, 'f.txt'), '1'); sh(a, 'add', '.'); sh(a, 'commit', '-qm', 'one'); sh(a, 'push', '-q', 'origin', 'HEAD:main'); sh(a, 'branch', '--set-upstream-to=origin/main');
  const b = join(d, 'dev'); sh(d, 'clone', '-q', origin, b);
  const push = (txt: string) => { writeFileSync(join(b, 'f.txt'), txt); sh(b, 'commit', '-qam', txt); sh(b, 'push', '-q', 'origin', 'HEAD:main'); };
  return { a, push };
};
const ok = async () => true;

test('auto-update: current -> nothing; new commits -> fast-forward only; local edits -> untouched; failed smoke test -> rolled back; untracked data kept', async () => {
  const { a, push } = world(); writeFileSync(join(a, '.env'), 'SECRET=1'); // untracked, like .env / data/
  assert.equal((await autoUpdate({ root: a, smoke: ok })).status, 'current');
  push('two'); push('three');
  writeFileSync(join(a, 'f.txt'), 'my edit'); const dirty = await autoUpdate({ root: a, smoke: ok }); assert.equal(dirty.status, 'skipped'); assert.match(dirty.why!, /local edits/); assert.equal(readFileSync(join(a, 'f.txt'), 'utf8'), 'my edit', 'local edit kept');
  sh(a, 'checkout', '--', 'f.txt');
  const bad = await autoUpdate({ root: a, smoke: async () => false }); assert.equal(bad.status, 'rolled_back'); assert.equal(readFileSync(join(a, 'f.txt'), 'utf8'), '1', 'back on the old version'); assert.equal(sh(a, 'rev-parse', 'HEAD'), bad.from);
  const good = await autoUpdate({ root: a, smoke: ok }); assert.equal(good.status, 'updated'); assert.equal(good.commits, 2); assert.equal(readFileSync(join(a, 'f.txt'), 'utf8'), 'three'); assert.equal(readFileSync(join(a, '.env'), 'utf8'), 'SECRET=1');
  assert.equal((await autoUpdate({ root: a, smoke: ok })).status, 'current');
});

test('auto-update: diverged local commits and non-git folders are skipped, never force-reset', async () => {
  const { a, push } = world(); writeFileSync(join(a, 'g.txt'), 'x'); sh(a, 'add', '.'); sh(a, 'commit', '-qm', 'local'); push('remote');
  const r = await autoUpdate({ root: a, smoke: ok }); assert.equal(r.status, 'skipped'); assert.match(r.why!, /diverge/); assert.equal(readFileSync(join(a, 'g.txt'), 'utf8'), 'x');
  assert.equal((await autoUpdate({ root: tmpDir(), smoke: ok })).status, 'skipped');
});
