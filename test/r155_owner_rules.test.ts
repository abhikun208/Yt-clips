import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config.ts';
import { tmpDir } from './helpers.ts';

const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
test('render no longer uses the old corner-edge facecam finder', () => {
  const r = src('../src/edit/render.ts');
  assert.doesNotMatch(r, /await detectFacecam\(/); assert.match(r, /detectCamRect/); assert.match(r, /CAM_DETECT_VER = 4/);
});
test('no DAILY_CAP gate in the publish path (schedule alone decides)', () => {
  assert.doesNotMatch(src('../src/publish/service.ts'), /`DAILY_CAP:/);
});
test('moments-only is the default: no filler backup clips', () => {
  assert.equal((loadConfig(tmpDir(), { dataDir: tmpDir() }) as { clip: { momentsOnly?: boolean } }).clip.momentsOnly, true);
});
