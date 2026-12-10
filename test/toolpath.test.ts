import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpDir } from './helpers.ts';

test('a hand-built ~/whisper.cpp/build/bin/whisper-cli is found without being on PATH (the "whisper-cli: nahi mila" case)', () => {
  const home = tmpDir(); const bin = join(home, 'whisper.cpp', 'build', 'bin'); mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, 'whisper-cli'), '#!/bin/sh\nexit 0\n'); chmodSync(join(bin, 'whisper-cli'), 0o755);
  const code = `import('${process.cwd()}/src/util/proc.ts').then(async (m) => { process.stdout.write(String(await m.which('whisper-cli'))); })`;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { env: { ...process.env, PATH: '/usr/bin:/bin', HOME: home, WHISPER_CPP_DIR: '' }, encoding: 'utf8' }); assert.equal(r.stdout, 'true', r.stderr);
  const none = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { env: { ...process.env, PATH: '/usr/bin:/bin', HOME: tmpDir(), WHISPER_CPP_DIR: '' }, encoding: 'utf8' }); assert.equal(none.stdout, 'false', 'not found when it is really absent');
});
